"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ArrowRight, Check, Eye, EyeOff, Lock, ShieldCheck, User } from "lucide-react";
import { BrandTitle, LogoMark } from "@/components/Logo";
import { ApiClient } from "@/lib/apiClient";

export default function LoginPage() {
  const router = useRouter();
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const signedIn = await ApiClient.login(user, password, remember);
      router.push(signedIn.mustChangePassword ? "/change-password" : "/");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error de acceso");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 py-10">
      <form onSubmit={(e) => void submit(e)} className="flex w-full max-w-[480px] flex-col items-center gap-[18px] rounded-2xl border border-line bg-card p-6 shadow-md sm:p-10">
        <div className="flex flex-col items-center gap-3">
          <LogoMark size={56} radius={12} />
          <BrandTitle size={24} />
          <p className="text-[11px] font-bold text-muted">SISTEMA DE GESTIÓN CONTABLE &amp; CLIENTES</p>
        </div>
        <div className="h-px w-full bg-line" />
        <div className="flex w-full flex-col gap-1.5">
          <h1 className="text-xl font-bold">Iniciar Sesión</h1>
          <p className="text-[13px] text-muted">Ingresa tus credenciales profesionales para acceder al portal.</p>
        </div>
        <div className="flex w-full flex-col gap-3.5">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-muted">Usuario o Correo Electrónico</span>
            <span className="flex items-center gap-2.5 rounded-lg border border-line bg-surface px-3.5 py-2 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/30">
              <User size={14} className="text-muted" />
              <input
                className="min-h-8 min-w-0 flex-1 bg-transparent text-[13px] outline-none"
                value={user}
                onChange={(e) => setUser(e.target.value)}
                autoComplete="username"
                placeholder="nombre@sufirma.com"
                required
              />
            </span>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-muted">Contraseña</span>
            <span className="flex items-center justify-between gap-2.5 rounded-lg border border-line bg-surface px-3.5 py-2 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/30">
              <Lock size={14} className="text-muted" />
              <input
                className="min-h-8 min-w-0 flex-1 bg-transparent text-[13px] outline-none"
                type={show ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
              <button type="button" className="icon-btn !min-h-8 !min-w-8" aria-label="Mostrar contraseña" onClick={() => setShow((s) => !s)}>
                {show ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </span>
          </label>
        </div>
        <div className="flex w-full items-center justify-between">
          <label className="flex min-h-11 items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="peer sr-only" />
            <span className="flex h-[18px] w-[18px] items-center justify-center rounded border border-line bg-surface text-white peer-checked:border-brand peer-checked:bg-brand peer-focus-visible:ring-2 peer-focus-visible:ring-brand/60">
              {remember && <Check size={12} strokeWidth={3} />}
            </span>
            Recordar sesión
          </label>
          <a href="mailto:soporte@example.com" className="text-xs font-bold text-brand-light hover:underline">
            ¿Olvidó su contraseña?
          </a>
        </div>
        {error && (
          <p role="alert" className="w-full rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-xs text-bad">
            {error}
          </p>
        )}
        <button className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-brand py-3.5 text-sm font-bold text-white" disabled={busy}>
          Ingresar al Sistema <ArrowRight size={16} />
        </button>
        <p className="flex items-center gap-1.5 text-[11px] text-muted">
          <ShieldCheck size={12} className="text-ok" /> Conexión cifrada SSL 256-bit • Acceso restringido
        </p>
      </form>
      <p className="text-center text-xs text-muted">© 2026 AccountAI. Gestión de clientes para firmas contables.</p>
    </main>
  );
}
