"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Bell, CalendarCheck, ChevronDown, LogOut, ShieldCheck, X } from "lucide-react";
import { ApiClient } from "@/lib/apiClient";
import type { ClientSummary, SessionUser } from "@/lib/types";
import { HeaderSearch } from "./HeaderSearch";
import { Logo } from "./Logo";
import { useDialogA11y } from "./useDialogA11y";

function initialsOf(name: string): string {
  return name
    .replace(/^(Lic\.|Lcdo\.|Lcda\.)\s*/i, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
}

function PasswordDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useDialogA11y(dialogRef, onClose);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await ApiClient.changePassword(current, next);
      router.push("/login");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cambiar la contraseña");
      setBusy(false);
    }
  }

  return (
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="password-dialog-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <form onSubmit={(e) => void submit(e)} className="flex w-full max-w-sm flex-col gap-3 rounded-[10px] bg-card p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 id="password-dialog-title" className="section-bar">Cambiar contraseña</h2>
          <button type="button" className="icon-btn" aria-label="Cerrar" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <label>
          <span className="label">Contraseña actual</span>
          <input className="field" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
        </label>
        <label>
          <span className="label">Nueva contraseña (mínimo 10 caracteres)</span>
          <input className="field" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" minLength={10} required />
        </label>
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

export function AppHeader() {
  const router = useRouter();
  const [clients, setClients] = useState<ClientSummary[]>([]);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [menu, setMenu] = useState<"user" | "bell" | null>(null);
  const [passwordOpen, setPasswordOpen] = useState(false);

  useEffect(() => {
    ApiClient.listClients()
      .then(setClients)
      .catch((error) => console.error("pending notifications unavailable", error));
    ApiClient.me()
      .then(setUser)
      .catch((error) => console.error("session lookup failed", error));
  }, []);

  const pending = clients.filter((c) => c.status === "PENDIENTE_DGII");

  async function logout(): Promise<void> {
    try {
      await ApiClient.logout();
    } finally {
      router.push("/login");
    }
  }

  return (
    <header className="border-b border-line bg-card print:hidden">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 lg:h-[72px] lg:flex-nowrap lg:px-8 lg:py-0">
        <Link href="/" aria-label="Inicio">
          <Logo subtitle="SISTEMA DE GESTIÓN CONTABLE Y CLIENTES" />
        </Link>
        <HeaderSearch />
        <div className="relative flex items-center gap-4">
          <Link href="/compliance" aria-label="Cumplimiento" className="flex h-11 min-w-11 items-center justify-center gap-2 rounded-md bg-surface px-3 text-xs font-bold lg:h-9">
            <CalendarCheck size={14} />
            <span className="hidden sm:inline">Cumplimiento</span>
          </Link>
          <button
            className="relative flex h-11 w-11 items-center justify-center rounded-md bg-surface lg:h-9 lg:w-9"
            aria-label="Notificaciones"
            onClick={() => setMenu(menu === "bell" ? null : "bell")}
          >
            <Bell size={14} />
            {pending.length > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 text-[9px] font-bold text-white">
                {pending.length}
              </span>
            )}
          </button>
          <button
            className="flex items-center gap-2.5 rounded-lg bg-surface px-3 py-1.5 text-left"
            aria-label="Menú de usuario"
            onClick={() => setMenu(menu === "user" ? null : "user")}
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand text-[11px] font-bold text-white">{user ? initialsOf(user.name) : ".."}</span>
            <span className="hidden flex-col gap-px sm:flex">
              <span className="text-xs font-bold">{user?.name ?? "Cargando..."}</span>
              <span className="text-[10px] text-brand-light">{user?.role === "admin" ? "Administrador" : "Contador Asignado"}</span>
            </span>
            <ChevronDown size={12} className="text-muted" />
          </button>
          {menu === "bell" && (
            <div className="absolute right-0 top-full z-40 mt-2 w-72 overflow-hidden rounded-lg border border-line bg-card shadow-xl">
              <div className="px-3 py-2 text-[11px] font-bold text-muted">PENDIENTES DGII</div>
              {pending.length === 0 && <div className="px-3 pb-3 text-xs text-muted">Sin notificaciones</div>}
              {pending.map((c) => (
                <Link key={c.id} href={`/clients/${c.id}`} onClick={() => setMenu(null)} className="block min-h-11 px-3 py-2 text-xs hover:bg-surface">
                  <span className="block font-bold">{c.name}</span>
                  <span className="text-muted">Declaración pendiente • {c.rnc}</span>
                </Link>
              ))}
            </div>
          )}
          {menu === "user" && (
            <div className="absolute right-0 top-full z-40 mt-2 w-60 overflow-hidden rounded-lg border border-line bg-card shadow-xl">
              <div className="border-b border-line px-3 py-2 text-xs">
                <div className="font-bold">{user?.name}</div>
                <div className="text-muted">{user?.email}</div>
              </div>
              {user?.role === "admin" && (
                <Link href="/admin" onClick={() => setMenu(null)} className="flex min-h-11 items-center gap-2 px-3 py-2 text-xs hover:bg-surface">
                  <ShieldCheck size={14} /> Usuarios y auditoría
                </Link>
              )}
              <button
                className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-xs hover:bg-surface"
                onClick={() => {
                  setMenu(null);
                  setPasswordOpen(true);
                }}
              >
                Cambiar contraseña
              </button>
              <button className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-xs hover:bg-surface" onClick={() => void logout()}>
                <LogOut size={14} /> Cerrar sesión
              </button>
            </div>
          )}
        </div>
      </div>
      {passwordOpen && <PasswordDialog onClose={() => setPasswordOpen(false)} />}
    </header>
  );
}
