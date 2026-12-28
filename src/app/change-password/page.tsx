"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { BrandTitle, LogoMark } from "@/components/Logo";
import { ApiClient } from "@/lib/apiClient";

export default function ChangePasswordPage() {
  const router = useRouter();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setError("");
    if (next !== confirm) {
      setError("Las contraseñas nuevas no coinciden");
      return;
    }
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
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <form onSubmit={(e) => void submit(e)} className="flex w-full max-w-[420px] flex-col gap-4 rounded-2xl border border-line bg-card p-6 shadow-md sm:p-10">
        <div className="flex flex-col items-center gap-3">
          <LogoMark size={56} radius={12} />
          <BrandTitle size={20} />
        </div>
        <h1 className="text-xl font-bold">Cambie su contraseña</h1>
        <p className="text-[13px] text-muted">Por seguridad debe elegir una contraseña nueva (mínimo 10 caracteres) antes de continuar.</p>
        <label>
          <span className="label">Contraseña actual o temporal</span>
          <input className="field" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
        </label>
        <label>
          <span className="label">Nueva contraseña</span>
          <input className="field" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" minLength={10} required />
        </label>
        <label>
          <span className="label">Repetir nueva contraseña</span>
          <input className="field" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" minLength={10} required />
        </label>
        {error && (
          <p role="alert" className="rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-xs text-bad">
            {error}
          </p>
        )}
        <button className="btn-primary" disabled={busy}>
          {busy ? "Guardando…" : "Guardar y continuar"}
        </button>
      </form>
    </main>
  );
}
