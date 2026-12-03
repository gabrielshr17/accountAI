import { getDb } from "./db";
import type { AuditEntry, SessionUser } from "./types";

export function recordAudit(user: Pick<SessionUser, "id" | "email"> | null, action: string, entity: string, entityId?: string, detail?: string): void {
  getDb()
    .prepare("INSERT INTO audit_log (at, user_id, user_email, action, entity, entity_id, detail) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(new Date().toISOString(), user?.id ?? null, user?.email ?? null, action, entity, entityId ?? null, detail ?? null);
}

export function listAudit(limit = 200): AuditEntry[] {
  const rows = getDb()
    .prepare("SELECT id, at, user_email AS userEmail, action, entity, entity_id AS entityId, detail FROM audit_log ORDER BY id DESC LIMIT ?")
    .all(limit) as unknown as AuditEntry[];
  return rows;
}
