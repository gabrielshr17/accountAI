"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { Copy, KeyRound, ListChecks, LogOut, Pencil, Power, TriangleAlert, X } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { BackupPanel } from "@/components/BackupPanel";
import { useToast } from "@/components/Toast";
import { useMe } from "@/components/useMe";
import { ApiClient } from "@/lib/apiClient";
import { DEFAULT_PERMISSIONS, type AuditEntry, type ClientSummary, type Permissions, type UserDetail, type UserRole } from "@/lib/types";

const PERMISSION_LABELS: Record<keyof Permissions, string> = {
  createClients: "Crear clientes",
  editClients: "Editar clientes",
  deleteClients: "Eliminar clientes",
  viewCredentials: "Ver credenciales y matrices",
  manageFiles: "Subir y renombrar archivos",
  deleteFiles: "Eliminar archivos y certificado",
};

function formatDate(value: string | null): string {
  return value ? new Date(value).toLocaleString("es-DO") : "Nunca";
}

interface FormState {
  name: string;
  email: string;
  role: UserRole;
  password: string;
  allClients: boolean;
  permissions: Permissions;
  clientIds: string[];
}

function AccessFields({ form, setForm, clients }: { form: FormState; setForm: (next: FormState) => void; clients: ClientSummary[] }) {
  if (form.role === "admin") return <p className="text-xs text-muted">Los administradores ven y gestionan todo.</p>;
  return (
    <div className="flex flex-col gap-3">
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="label">Puede</legend>
        {(Object.keys(PERMISSION_LABELS) as (keyof Permissions)[]).map((key) => (
          <label key={key} className="flex min-h-11 items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={form.permissions[key]}
              onChange={(e) => setForm({ ...form, permissions: { ...form.permissions, [key]: e.target.checked } })}
              className="h-4 w-4 accent-brand"
            />
            {PERMISSION_LABELS[key]}
          </label>
        ))}
      </fieldset>
      <fieldset className="flex flex-col gap-1">
        <legend className="label">Clientes que puede ver</legend>
        <label className="flex min-h-11 items-center gap-2 text-xs font-bold">
          <input type="checkbox" checked={form.allClients} onChange={(e) => setForm({ ...form, allClients: e.target.checked })} className="h-4 w-4 accent-brand" />
          Todos los clientes
        </label>
        {!form.allClients && (
          <div className="flex max-h-44 flex-col overflow-y-auto rounded-md bg-surface p-2">
            {clients.length === 0 && <span className="p-2 text-xs text-muted">No hay clientes.</span>}
            {clients.map((c) => (
              <label key={c.id} className="flex min-h-11 items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={form.clientIds.includes(c.id)}
                  onChange={(e) => setForm({ ...form, clientIds: e.target.checked ? [...form.clientIds, c.id] : form.clientIds.filter((id) => id !== c.id) })}
                  className="h-4 w-4 accent-brand"
                />
                {c.name} <span className="font-mono text-muted">{c.rnc}</span>
              </label>
            ))}
          </div>
        )}
      </fieldset>
    </div>
  );
}

function UserDialog({ user, clients, onClose, onSaved }: { user: UserDetail | null; clients: ClientSummary[]; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<FormState>({
    name: user?.name ?? "",
    email: user?.email ?? "",
    role: user?.role ?? "accountant",
    password: "",
    allClients: user?.allClients ?? false,
    permissions: user?.permissions ?? DEFAULT_PERMISSIONS,
    clientIds: user?.clientIds ?? [],
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const access = { allClients: form.allClients, permissions: form.permissions, clientIds: form.clientIds };
      if (user) await ApiClient.updateUser(user.id, { name: form.name, email: form.email, role: form.role, ...access });
      else await ApiClient.createUser({ name: form.name, email: form.email, role: form.role, password: form.password, ...access });
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar");
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={user ? "Editar usuario" : "Nuevo usuario"}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <form
        onSubmit={(e) => void submit(e)}
        className="flex max-h-[92vh] w-full max-w-xl flex-col gap-3 overflow-y-auto rounded-[10px] bg-card p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="section-bar">{user ? "Editar usuario" : "Nuevo usuario"}</h2>
          <button type="button" className="icon-btn" aria-label="Cerrar" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>
            <span className="label">Nombre</span>
            <input className="field" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </label>
          <label>
            <span className="label">Correo</span>
            <input className="field" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
          </label>
          <label>
            <span className="label">Rol</span>
            <select className="field" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}>
              <option value="accountant">Contador</option>
              <option value="admin">Administrador</option>
            </select>
          </label>
          {!user && (
            <label>
              <span className="label">Contraseña temporal (10+ caracteres)</span>
              <input className="field" type="text" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} minLength={10} required />
            </label>
          )}
        </div>
        <AccessFields form={form} setForm={setForm} clients={clients} />
        {!user && <p className="text-[11px] text-muted">El usuario deberá cambiar esta contraseña al entrar por primera vez.</p>}
        {error && (
          <p role="alert" className="text-xs text-bad">
            {error}
          </p>
        )}
        <button className="btn-primary" disabled={busy}>
          {busy ? "Guardando…" : "Guardar"}
        </button>
      </form>
    </div>
  );
}

export default function AdminPage() {
  const { copy } = useToast();
  const me = useMe();
  const [users, setUsers] = useState<UserDetail[]>([]);
  const [clients, setClients] = useState<ClientSummary[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<UserDetail | null | "new">(null);
  const [tempPassword, setTempPassword] = useState<{ email: string; password: string } | null>(null);
  const [filterUser, setFilterUser] = useState("");
  const [filterAction, setFilterAction] = useState("");
  const [temporaryStorage, setTemporaryStorage] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    ApiClient.getStorageStatus()
      .then((status) => setTemporaryStorage(status.required && !status.persistent))
      .catch((e) => console.error("storage status failed", e));
  }, []);

  const reload = useCallback(async (): Promise<void> => {
    try {
      const [u, a, c] = await Promise.all([ApiClient.listUsers(), ApiClient.listAudit(), ApiClient.listClients()]);
      setUsers(u);
      setAudit(a);
      setClients(c);
    } catch (e) {
      console.error("admin load failed", e);
      setError(e instanceof Error ? e.message : "Servicio no disponible");
    }
  }, []);

  useEffect(() => {
    ApiClient.listUsers()
      .then(async (u) => {
        setUsers(u);
        const [a, c] = await Promise.all([ApiClient.listAudit(), ApiClient.listClients()]);
        setAudit(a);
        setClients(c);
      })
      .catch((e) => {
        console.error("admin load failed", e);
        setError(e instanceof Error ? e.message : "Servicio no disponible");
      })
      .finally(() => setLoading(false));
  }, []);

  async function run(action: () => Promise<unknown>): Promise<void> {
    setError("");
    try {
      await action();
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo completar la acción");
    }
  }

  async function toggleActive(user: UserDetail): Promise<void> {
    if (user.active && !window.confirm(`¿Desactivar a ${user.name}? Perderá el acceso de inmediato.`)) return;
    await run(() => ApiClient.setUserActive(user.id, !user.active));
  }

  async function resetPassword(user: UserDetail): Promise<void> {
    if (!window.confirm(`¿Restablecer la contraseña de ${user.name}? Se cerrarán sus sesiones.`)) return;
    setError("");
    try {
      const result = await ApiClient.resetUserPassword(user.id);
      setTempPassword({ email: user.email, password: result.temporaryPassword });
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo restablecer la contraseña");
    }
  }

  async function logoutEverywhere(user: UserDetail): Promise<void> {
    if (!window.confirm(`¿Cerrar todas las sesiones de ${user.name}?`)) return;
    await run(() => ApiClient.logoutUserEverywhere(user.id));
  }

  const actions = Array.from(new Set(audit.map((a) => a.action))).sort();
  const shownAudit = audit.filter((a) => (!filterUser || a.userEmail === filterUser) && (!filterAction || a.action === filterAction));

  return (
    <>
      <AppHeader />
      <main className="mx-auto flex max-w-[1440px] flex-col gap-5 px-4 py-6 lg:px-8">
        {temporaryStorage && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-bad/40 bg-bad/10 p-3 text-xs text-bad">
            <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <p>
              <b>Almacenamiento temporal.</b> El servidor no tiene un disco persistente: los usuarios, clientes y archivos se borran cada vez que el servicio se reinicia. Conecte
              el disco antes de cargar datos reales.
            </p>
          </div>
        )}
        {error && (
          <p role="alert" className="rounded-lg border border-bad/40 bg-bad/10 p-3 text-xs text-bad">
            {error}
          </p>
        )}
        {tempPassword && (
          <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-brand/40 bg-brand/10 p-3 text-xs">
            <span>
              Contraseña temporal de <b>{tempPassword.email}</b>: <code className="font-mono text-sm font-bold">{tempPassword.password}</code>. Se muestra solo una vez.
            </span>
            <button className="btn-secondary" onClick={() => void copy(tempPassword.password)}>
              <Copy size={12} /> Copiar
            </button>
            <button className="btn-secondary" onClick={() => setTempPassword(null)}>
              Cerrar
            </button>
          </div>
        )}
        <Link href="/admin/access-types" className="btn-secondary min-h-11 self-start">
          <ListChecks size={14} /> Tipos de acceso
        </Link>
        <section className="panel">
          <div className="flex items-center justify-between gap-2">
            <h2 className="section-bar">Usuarios</h2>
            <button className="btn-primary" onClick={() => setEditing("new")}>
              Nuevo usuario
            </button>
          </div>
          {loading ? (
            <p role="status" className="text-xs text-muted">
              Cargando usuarios...
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
              <thead className="text-[11px] text-muted">
                <tr>
                  <th scope="col" className="py-1 pr-3">Nombre</th>
                  <th scope="col" className="pr-3">Correo</th>
                  <th scope="col" className="pr-3">Rol</th>
                  <th scope="col" className="pr-3">Estado</th>
                  <th scope="col" className="pr-3">Clientes</th>
                  <th scope="col" className="pr-3">Último acceso</th>
                  <th scope="col">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {!error && users.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-2 text-muted">
                      No hay usuarios.
                    </td>
                  </tr>
                )}
                {users.map((u) => (
                  <tr key={u.id} className="border-t border-line">
                    <td className="py-2 pr-3 font-bold">{u.name}</td>
                    <td className="min-w-0 break-all pr-3 text-muted">{u.email}</td>
                    <td className="pr-3">{u.role === "admin" ? "Administrador" : "Contador"}</td>
                    <td className="pr-3">
                      <span className={`rounded px-2 py-0.5 text-[11px] font-bold ${u.active ? "bg-okbg text-ok" : "bg-bad/15 text-bad"}`}>{u.active ? "Activo" : "Inactivo"}</span>
                      {u.mustChangePassword && <span className="ml-1 text-[11px] text-warn">cambio pendiente</span>}
                    </td>
                    <td className="pr-3">{u.role === "admin" || u.allClients ? "Todos" : u.clientIds.length}</td>
                    <td className="pr-3 font-mono">{formatDate(u.lastLoginAt)}</td>
                    <td>
                      <div className="flex">
                        <button className="icon-btn" aria-label={`Editar ${u.name}`} title="Editar" onClick={() => setEditing(u)}>
                          <Pencil size={14} />
                        </button>
                        <button
                          className="icon-btn"
                          aria-label={`${u.active ? "Desactivar" : "Activar"} ${u.name}`}
                          title={u.active ? "Desactivar" : "Activar"}
                          onClick={() => void toggleActive(u)}
                        >
                          <Power size={14} />
                        </button>
                        <button className="icon-btn" aria-label={`Restablecer contraseña de ${u.name}`} title="Restablecer contraseña" onClick={() => void resetPassword(u)}>
                          <KeyRound size={14} />
                        </button>
                        <button className="icon-btn" aria-label={`Cerrar sesiones de ${u.name}`} title="Cerrar todas las sesiones" onClick={() => void logoutEverywhere(u)}>
                          <LogOut size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </section>
        {me?.role === "admin" && <BackupPanel />}
        <section className="panel">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="section-bar">Registro de auditoría</h2>
            <div className="flex w-full min-w-0 flex-wrap gap-2">
              <select className="field !w-auto max-w-full min-w-0" aria-label="Filtrar por usuario" value={filterUser} onChange={(e) => setFilterUser(e.target.value)}>
                <option value="">Todos los usuarios</option>
                {users.map((u) => (
                  <option key={u.id} value={u.email}>
                    {u.email}
                  </option>
                ))}
              </select>
              <select className="field !w-auto max-w-full min-w-0" aria-label="Filtrar por acción" value={filterAction} onChange={(e) => setFilterAction(e.target.value)}>
                <option value="">Todas las acciones</option>
                {actions.map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[11px]">
              <thead className="text-muted">
                <tr>
                  <th scope="col" className="py-1 pr-3">Fecha</th>
                  <th scope="col" className="pr-3">Usuario</th>
                  <th scope="col" className="pr-3">Acción</th>
                  <th scope="col" className="pr-3">Entidad</th>
                  <th scope="col">Detalle</th>
                </tr>
              </thead>
              <tbody>
                {!error && shownAudit.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-2 text-muted">
                      No hay registros de auditoría.
                    </td>
                  </tr>
                )}
                {shownAudit.map((a) => (
                  <tr key={a.id} className="border-t border-line">
                    <td className="py-1.5 pr-3 font-mono">{new Date(a.at).toLocaleString("es-DO")}</td>
                    <td className="min-w-0 break-all pr-3">{a.userEmail ?? "—"}</td>
                    <td className="pr-3 font-bold text-brand-light">{a.action}</td>
                    <td className="pr-3">{a.entity}</td>
                    <td className="min-w-0 break-all text-muted">{a.detail ?? a.entityId ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
      {editing && <UserDialog user={editing === "new" ? null : editing} clients={clients} onClose={() => setEditing(null)} onSaved={() => void reload()} />}
    </>
  );
}
