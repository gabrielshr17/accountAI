import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { hashPassword, verifyPassword } from "./crypto";
import { recordAudit } from "./audit";
import { ServiceError } from "./clientService";
import { getDb } from "./db";
import { ALL_PERMISSIONS, DEFAULT_PERMISSIONS, type Permissions, type SessionUser, type UserDetail, type UserRole } from "./types";

export const SESSION_COOKIE = "accountai_session";

const SHORT_SESSION_MS = 12 * 60 * 60 * 1000;
const REMEMBER_SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;
const MAX_FAILED_ATTEMPTS_PER_IP = 20;
const LOCKOUT_MS = 15 * 60 * 1000;
const MAX_TRACKED_ATTEMPTS = 10000;
const MIN_PASSWORD_LENGTH = 10;
const DUMMY_HASH = hashPassword("accountai-dummy-password");

interface Attempt {
  count: number;
  resetAt: number;
}

const attempts = new Map<string, Attempt>();

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  password_hash: string;
  active: number;
  must_change_password: number;
  last_login_at: string | null;
  all_clients: number;
  permissions: string | null;
}

const USER_COLUMNS = "id, email, name, role, password_hash, active, must_change_password, last_login_at, all_clients, permissions";

function parsePermissions(raw: string | null): Permissions {
  if (!raw) return { ...DEFAULT_PERMISSIONS };
  try {
    return { ...DEFAULT_PERMISSIONS, ...(JSON.parse(raw) as Partial<Permissions>) };
  } catch {
    return { ...DEFAULT_PERMISSIONS };
  }
}

export function sanitizePermissions(input: Partial<Permissions> | undefined): Permissions {
  const base = { ...DEFAULT_PERMISSIONS };
  for (const key of Object.keys(base) as (keyof Permissions)[]) {
    if (typeof input?.[key] === "boolean") base[key] = input[key] as boolean;
  }
  return base;
}

function digest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function toSessionUser(row: UserRow): SessionUser {
  const admin = row.role === "admin";
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    active: row.active === 1,
    mustChangePassword: row.must_change_password === 1,
    lastLoginAt: row.last_login_at,
    allClients: admin || row.all_clients === 1,
    permissions: admin ? { ...ALL_PERMISSIONS } : parsePermissions(row.permissions),
  };
}

function checkLockout(key: string, max: number): void {
  const entry = attempts.get(key);
  if (entry && entry.resetAt > Date.now() && entry.count >= max) {
    throw new ServiceError("Demasiados intentos fallidos. Intente de nuevo en unos minutos.", 429);
  }
}

function makeRoomForAttempt(now: number): void {
  if (attempts.size < MAX_TRACKED_ATTEMPTS) return;
  for (const [key, entry] of attempts) if (entry.resetAt <= now) attempts.delete(key);
  while (attempts.size >= MAX_TRACKED_ATTEMPTS) {
    const oldest = attempts.keys().next();
    if (oldest.done) return;
    attempts.delete(oldest.value);
  }
}

function registerFailure(key: string): void {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt <= now) {
    if (!entry) makeRoomForAttempt(now);
    attempts.set(key, { count: 1, resetAt: now + LOCKOUT_MS });
  } else entry.count += 1;
}

export function resetAttempts(): void {
  attempts.clear();
}

export function authenticate(email: string, password: string, ip: string): SessionUser {
  const normalized = email.trim().toLowerCase();
  const key = `${ip}|${normalized}`;
  const ipKey = `${ip}|*`;
  checkLockout(key, MAX_FAILED_ATTEMPTS);
  checkLockout(ipKey, MAX_FAILED_ATTEMPTS_PER_IP);
  const row = getDb().prepare(`SELECT ${USER_COLUMNS} FROM users WHERE email = ?`).get(normalized) as UserRow | undefined;
  const ok = verifyPassword(password, row?.password_hash ?? DUMMY_HASH);
  if (!row || !ok || row.active !== 1) {
    registerFailure(key);
    registerFailure(ipKey);
    throw new ServiceError("Credenciales inválidas", 401);
  }
  attempts.delete(key);
  const loggedAt = new Date().toISOString();
  getDb().prepare("UPDATE users SET last_login_at = ? WHERE id = ?").run(loggedAt, row.id);
  return toSessionUser({ ...row, last_login_at: loggedAt });
}

export function createSession(userId: string, remember: boolean): { token: string; maxAgeSeconds: number | undefined } {
  const db = getDb();
  const now = Date.now();
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(now);
  const token = randomBytes(32).toString("hex");
  const ttl = remember ? REMEMBER_SESSION_MS : SHORT_SESSION_MS;
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)").run(digest(token), userId, now + ttl, now);
  return { token, maxAgeSeconds: remember ? Math.floor(ttl / 1000) : undefined };
}

export function getSessionUser(token: string | undefined): SessionUser | null {
  if (!token) return null;
  const row = getDb()
    .prepare(
      "SELECT u.id, u.email, u.name, u.role, u.password_hash, u.active, u.must_change_password, u.last_login_at, u.all_clients, u.permissions, s.expires_at AS expiresAt FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?",
    )
    .get(digest(token)) as (UserRow & { expiresAt: number }) | undefined;
  if (!row || row.active !== 1) return null;
  if (row.expiresAt < Date.now()) {
    destroySession(token);
    return null;
  }
  return toSessionUser(row);
}

export function destroySession(token: string | undefined): void {
  if (!token) return;
  getDb().prepare("DELETE FROM sessions WHERE token_hash = ?").run(digest(token));
}

export function destroyUserSessions(userId: string): void {
  getDb().prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
}

export function setSessionCookie(response: NextResponse, token: string, maxAgeSeconds: number | undefined): void {
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true",
    path: "/",
    maxAge: maxAgeSeconds,
  });
}

export function originState(request: NextRequest): "absent" | "match" | "mismatch" {
  const origin = request.headers.get("origin");
  if (!origin) return "absent";
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    return new URL(origin).host === host ? "match" : "mismatch";
  } catch (error) {
    console.error("origin header unreadable", { reason: error instanceof Error ? error.name : "unknown" });
    return "mismatch";
  }
}

export function assertSameOrigin(request: NextRequest): void {
  if (request.method === "GET" || request.method === "HEAD") return;
  if (originState(request) === "mismatch") throw new ServiceError("Origen no permitido", 403);
}

export const PASSWORD_CHANGE_REQUIRED = "Debe cambiar su contraseña";

export function requireUser(request: NextRequest, role?: UserRole, options: { allowPendingPasswordChange?: boolean } = {}): SessionUser {
  assertSameOrigin(request);
  const user = getSessionUser(request.cookies.get(SESSION_COOKIE)?.value);
  if (!user) throw new ServiceError("No autorizado", 401);
  if (user.mustChangePassword && !options.allowPendingPasswordChange) throw new ServiceError(PASSWORD_CHANGE_REQUIRED, 403);
  if (role && user.role !== role) throw new ServiceError("Permisos insuficientes", 403);
  return user;
}

export function verifyReauth(user: Pick<SessionUser, "id" | "email">, password: unknown, ip: string, route: string): void {
  if (typeof password !== "string" || password === "") throw new ServiceError("La contraseña es obligatoria", 400);
  const key = `reauth|${user.id}`;
  const ipKey = `reauth-ip|${ip}`;
  checkLockout(key, MAX_FAILED_ATTEMPTS);
  checkLockout(ipKey, MAX_FAILED_ATTEMPTS_PER_IP);
  const row = getDb().prepare("SELECT password_hash FROM users WHERE id = ?").get(user.id) as { password_hash: string } | undefined;
  const ok = verifyPassword(password, row?.password_hash ?? DUMMY_HASH);
  if (!row || !ok) {
    registerFailure(key);
    registerFailure(ipKey);
    recordAudit(user, "backup.reauth_failed", "backup", undefined, `route=${route}`);
    throw new ServiceError("Contraseña incorrecta", 403);
  }
  attempts.delete(key);
}

function trustedProxyHops(): number {
  const parsed = Number.parseInt(process.env.TRUSTED_PROXY_HOPS ?? "1", 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : 1;
}

export function clientIp(request: NextRequest): string {
  const hops = trustedProxyHops();
  if (hops === 0) return "local";
  const chain = (request.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");
  return chain[chain.length - hops] ?? "local";
}

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function assertPassword(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) throw new ServiceError(`La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres`, 400);
}

function findUser(id: string): UserRow {
  const row = getDb().prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).get(id) as UserRow | undefined;
  if (!row) throw new ServiceError("Usuario no encontrado", 404);
  return row;
}

function activeAdminsExcept(id: string): number {
  const row = getDb().prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id != ?").get(id) as { n: number };
  return row.n;
}

function assertAdminRemains(target: UserRow, actorId: string, becomesInactive: boolean, becomesNonAdmin: boolean): void {
  if (target.role !== "admin" || target.active !== 1) return;
  if (!becomesInactive && !becomesNonAdmin) return;
  if (target.id === actorId) throw new ServiceError("No puede desactivar ni quitarse el rol de administrador a sí mismo", 400);
  if (activeAdminsExcept(target.id) === 0) throw new ServiceError("Debe quedar al menos un administrador activo", 409);
}

export interface CreateUserOptions {
  mustChangePassword?: boolean;
  allClients?: boolean;
  permissions?: Partial<Permissions>;
  clientIds?: string[];
}

export function createUser(email: string, name: string, role: UserRole, password: string, options: CreateUserOptions = {}): SessionUser {
  const normalized = email.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(normalized)) throw new ServiceError("Correo inválido", 400);
  if (!name.trim()) throw new ServiceError("El nombre es obligatorio", 400);
  assertPassword(password);
  if (role !== "admin" && role !== "accountant") throw new ServiceError("Rol inválido", 400);
  const db = getDb();
  if (db.prepare("SELECT id FROM users WHERE email = ?").get(normalized)) throw new ServiceError("Ya existe un usuario con ese correo", 409);
  const id = randomUUID();
  db.prepare(
    "INSERT INTO users (id, email, name, role, password_hash, created_at, active, must_change_password, all_clients, permissions) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)",
  ).run(
    id,
    normalized,
    name.trim(),
    role,
    hashPassword(password),
    new Date().toISOString(),
    options.mustChangePassword === false ? 0 : 1,
    options.allClients ? 1 : 0,
    JSON.stringify(sanitizePermissions(options.permissions)),
  );
  if (options.clientIds) setUserClients(id, options.clientIds);
  return toSessionUser(findUser(id));
}

export function setUserClients(userId: string, clientIds: string[]): void {
  const db = getDb();
  findUser(userId);
  const unique = Array.from(new Set(clientIds));
  for (const clientId of unique) {
    if (!db.prepare("SELECT id FROM clients WHERE id = ?").get(clientId)) throw new ServiceError("Cliente no encontrado", 404);
  }
  db.prepare("DELETE FROM client_assignments WHERE user_id = ?").run(userId);
  const insert = db.prepare("INSERT INTO client_assignments (client_id, user_id) VALUES (?, ?)");
  for (const clientId of unique) insert.run(clientId, userId);
}

export function listUsers(): UserDetail[] {
  const db = getDb();
  const rows = db.prepare(`SELECT ${USER_COLUMNS} FROM users ORDER BY created_at`).all() as unknown as UserRow[];
  const assignments = db.prepare("SELECT client_id AS clientId, user_id AS userId FROM client_assignments").all() as { clientId: string; userId: string }[];
  return rows.map((row) => ({ ...toSessionUser(row), clientIds: assignments.filter((a) => a.userId === row.id).map((a) => a.clientId) }));
}

export interface UserUpdate {
  name?: string;
  email?: string;
  role?: UserRole;
  allClients?: boolean;
  permissions?: Partial<Permissions>;
  clientIds?: string[];
}

export function updateUser(actor: Pick<SessionUser, "id">, id: string, update: UserUpdate): SessionUser {
  const db = getDb();
  const target = findUser(id);
  const name = update.name === undefined ? target.name : update.name.trim();
  if (!name) throw new ServiceError("El nombre es obligatorio", 400);
  const email = update.email === undefined ? target.email : update.email.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(email)) throw new ServiceError("Correo inválido", 400);
  const duplicate = db.prepare("SELECT id FROM users WHERE email = ? AND id != ?").get(email, id);
  if (duplicate) throw new ServiceError("Ya existe un usuario con ese correo", 409);
  const role = update.role ?? target.role;
  if (role !== "admin" && role !== "accountant") throw new ServiceError("Rol inválido", 400);
  assertAdminRemains(target, actor.id, false, role !== "admin");
  const permissions = sanitizePermissions({ ...parsePermissions(target.permissions), ...update.permissions });
  const allClients = update.allClients === undefined ? target.all_clients === 1 : update.allClients;
  db.prepare("UPDATE users SET name = ?, email = ?, role = ?, all_clients = ?, permissions = ? WHERE id = ?").run(
    name,
    email,
    role,
    allClients ? 1 : 0,
    JSON.stringify(permissions),
    id,
  );
  if (update.clientIds) setUserClients(id, update.clientIds);
  if (role !== target.role || email !== target.email) destroyUserSessions(id);
  return toSessionUser(findUser(id));
}

export function setUserActive(actor: Pick<SessionUser, "id">, id: string, active: boolean): SessionUser {
  const target = findUser(id);
  assertAdminRemains(target, actor.id, !active, false);
  getDb()
    .prepare("UPDATE users SET active = ? WHERE id = ?")
    .run(active ? 1 : 0, id);
  if (!active) destroyUserSessions(id);
  return toSessionUser(findUser(id));
}

export function resetUserPassword(id: string): string {
  findUser(id);
  const temporary = randomBytes(9).toString("base64url");
  getDb().prepare("UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?").run(hashPassword(temporary), id);
  destroyUserSessions(id);
  return temporary;
}

export function changePassword(userId: string, current: string, next: string): void {
  assertPassword(next);
  const key = `pwchange|${userId}`;
  checkLockout(key, MAX_FAILED_ATTEMPTS);
  const row = getDb().prepare("SELECT password_hash FROM users WHERE id = ?").get(userId) as { password_hash: string } | undefined;
  if (!row || !verifyPassword(current, row.password_hash)) {
    registerFailure(key);
    throw new ServiceError("La contraseña actual es incorrecta", 400);
  }
  attempts.delete(key);
  if (current === next) throw new ServiceError("La nueva contraseña debe ser distinta de la actual", 400);
  getDb().prepare("UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?").run(hashPassword(next), userId);
  destroyUserSessions(userId);
}
