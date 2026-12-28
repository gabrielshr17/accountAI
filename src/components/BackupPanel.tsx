"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { Check, Download, FileArchive, ShieldAlert, TriangleAlert, Upload, X } from "lucide-react";
import { ApiClient } from "@/lib/apiClient";
import { PASSPHRASE_MAX, PASSPHRASE_MIN } from "@/lib/backup/backupConfig";
import type { SafetyCopyInfo } from "@/lib/types";
import { useBackupExport } from "./useBackupExport";
import { isProtectedArchive, useBackupImport } from "./useBackupImport";

const CONFIRM_WORD = "RESTAURAR";

const MIB = 1024 * 1024;

function passphraseProblem(passphrase: string, confirm: string): string {
  const length = Array.from(passphrase).length;
  if (length < PASSPHRASE_MIN) return `La frase debe tener al menos ${PASSPHRASE_MIN} caracteres`;
  if (length > PASSPHRASE_MAX) return `La frase no puede superar ${PASSPHRASE_MAX} caracteres`;
  if (passphrase !== confirm) return "Las frases no coinciden";
  return "";
}

function formatSize(bytes: number): string {
  return bytes >= MIB ? `${(bytes / MIB).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatDate(value: string): string {
  return new Date(value).toLocaleString("es-DO");
}

function Progress({ percent, label }: { percent: number; label: string }) {
  return (
    <div className="flex flex-col gap-1" role="status">
      <progress className="h-2 w-full accent-brand" value={percent} max={100} aria-label={label} />
      <span className="text-[11px] text-muted">
        {label} {percent}%
      </span>
    </div>
  );
}

function ExportCard() {
  const { state, start, cancel, reset } = useBackupExport();
  const [password, setPassword] = useState("");
  const [protect, setProtect] = useState(true);
  const [passphrase, setPassphrase] = useState("");
  const [confirm, setConfirm] = useState("");
  const problem = protect ? passphraseProblem(passphrase, confirm) : "";
  const busy = state.kind === "preparing";
  const canStart = password !== "" && problem === "" && !busy;

  return (
    <section className="panel min-w-0" aria-labelledby="backup-export-title">
      <h2 id="backup-export-title" className="section-bar">
        Descargar respaldo
      </h2>
      <p className="text-xs text-muted">
        Incluye clientes, credenciales cifradas, tarjetas, usuarios con sus contraseñas protegidas, registro de auditoría y documentos. No incluye sesiones, el padrón DGII, la
        clave de cifrado ni las contraseñas de configuración.
      </p>
      <label className="block">
        <span className="label">Su contraseña actual</span>
        <input className="field" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <label className="flex min-h-11 items-center gap-2 text-xs font-bold">
        <input type="checkbox" className="h-4 w-4 accent-brand" checked={protect} onChange={(e) => setProtect(e.target.checked)} />
        Proteger con frase de contraseña (recomendado)
      </label>
      {protect ? (
        <div className="flex flex-col gap-2">
          <label className="block">
            <span className="label">Frase de contraseña</span>
            <input
              id="backup-passphrase"
              className="field"
              type="password"
              autoComplete="new-password"
              value={passphrase}
              aria-invalid={passphrase !== "" && problem !== "" ? true : undefined}
              aria-describedby={passphrase !== "" && problem !== "" ? "backup-passphrase-error" : undefined}
              onChange={(e) => setPassphrase(e.target.value)}
            />
          </label>
          <label className="block">
            <span className="label">Repita la frase</span>
            <input
              id="backup-passphrase-confirm"
              className="field"
              type="password"
              autoComplete="new-password"
              value={confirm}
              aria-invalid={passphrase !== "" && problem !== "" ? true : undefined}
              aria-describedby={passphrase !== "" && problem !== "" ? "backup-passphrase-error" : undefined}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </label>
          {passphrase !== "" && problem !== "" && (
            <p id="backup-passphrase-error" role="alert" className="flex items-start gap-1 text-[11px] text-bad">
              <TriangleAlert size={12} className="mt-px shrink-0" aria-hidden="true" />
              {problem}
            </p>
          )}
          <p className="flex items-start gap-1 rounded-md border border-warn/40 bg-warn/10 p-2 text-[11px]">
            <TriangleAlert size={12} className="mt-px shrink-0" aria-hidden="true" />
            Si pierde la frase, el respaldo no se puede abrir.
          </p>
        </div>
      ) : (
        <p className="flex items-start gap-1 rounded-md border border-warn/40 bg-warn/10 p-2 text-[11px]">
          <TriangleAlert size={12} className="mt-px shrink-0" aria-hidden="true" />
          Sin frase, los nombres, RNC, correos y teléfonos se pueden leer dentro del archivo.
        </p>
      )}
      {state.kind === "preparing" && <Progress percent={state.percent} label={state.phase} />}
      {state.kind === "ready" && (
        <p role="status" className="flex items-center gap-1 rounded-md bg-okbg p-2 text-xs font-bold text-ok">
          <Check size={14} aria-hidden="true" /> La descarga empezó en su navegador
        </p>
      )}
      {state.kind === "error" && (
        <p role="alert" className="rounded-md border border-bad/40 bg-bad/10 p-2 text-xs text-bad">
          {state.message}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-primary min-h-11 lg:min-h-0"
          disabled={!canStart}
          onClick={() => {
            const secret = protect ? passphrase : undefined;
            void start(password, secret).then(() => setPassword(""));
          }}
        >
          <Download size={14} aria-hidden="true" /> Descargar respaldo
        </button>
        {busy && (
          <button type="button" className="btn-secondary min-h-11 lg:min-h-0" onClick={() => void cancel()}>
            <X size={14} aria-hidden="true" /> Cancelar
          </button>
        )}
        {(state.kind === "ready" || state.kind === "error") && (
          <button type="button" className="btn-secondary min-h-11 lg:min-h-0" onClick={reset}>
            Hacer otro respaldo
          </button>
        )}
      </div>
    </section>
  );
}

function ImportCard() {
  const { view, validate, apply, cancel, reset } = useBackupImport();
  const [file, setFile] = useState<File | null>(null);
  const [protectedFile, setProtectedFile] = useState(false);
  const [password, setPassword] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [word, setWord] = useState("");
  const [applyPassword, setApplyPassword] = useState("");
  const [acknowledge, setAcknowledge] = useState(false);
  const [dragging, setDragging] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const working = view.status === "uploading" || view.status === "validating" || view.status === "applying";

  useEffect(() => {
    if (!working) return;
    const guard = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [working]);

  useEffect(() => {
    if (view.status === "validated") summaryRef.current?.focus();
    if (view.status === "done") resultRef.current?.focus();
  }, [view.status]);

  async function choose(next: File | null): Promise<void> {
    reset();
    setFile(next);
    setPassphrase("");
    setProtectedFile(next ? await isProtectedArchive(next) : false);
  }

  function drop(event: DragEvent): void {
    event.preventDefault();
    setDragging(false);
    const dropped = event.dataTransfer.files[0];
    if (dropped && !working) void choose(dropped);
  }

  const summary = view.summary;
  const importerMissing = summary?.importerMissing === true;
  const canValidate = file !== null && (password !== "" || view.canRetryValidation) && (!protectedFile || passphrase !== "") && !working && view.status !== "validated";
  const canApply = view.status === "validated" && word === CONFIRM_WORD && applyPassword !== "" && (!importerMissing || acknowledge);

  return (
    <section className="panel min-w-0" aria-labelledby="backup-import-title">
      <h2 id="backup-import-title" className="section-bar">
        Restaurar desde un respaldo
      </h2>
      {view.status !== "done" && (
        <>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={drop}
            className={`flex flex-col gap-2 rounded-md p-3 md:border-2 md:border-dashed ${dragging ? "border-brand bg-brand/10" : "border-line bg-surface"}`}
          >
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs font-bold text-brand-light">
              <FileArchive size={16} aria-hidden="true" />
              {file ? file.name : "Elegir archivo de respaldo (.zip o .aibk)"}
              <input
                type="file"
                accept=".zip,.aibk"
                className="sr-only"
                aria-label="Archivo de respaldo"
                disabled={working}
                onChange={(e) => void choose(e.target.files?.[0] ?? null)}
              />
            </label>
            {file && <span className="text-[11px] text-muted">{formatSize(file.size)}</span>}
            <span className="hidden text-[11px] text-muted md:block">También puede arrastrar el archivo aquí.</span>
          </div>
          <label className="block">
            <span className="label">Su contraseña actual</span>
            <input className="field" type="password" autoComplete="current-password" value={password} disabled={working} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {protectedFile && (
            <label className="block">
              <span className="label">Frase de contraseña del respaldo</span>
              <input className="field" type="password" autoComplete="off" value={passphrase} disabled={working} onChange={(e) => setPassphrase(e.target.value)} />
            </label>
          )}
          {view.status === "uploading" && <Progress percent={view.percent} label="Subiendo el archivo" />}
          {view.status === "validating" && <Progress percent={view.percent} label={view.phase || "Validando el respaldo"} />}
          {view.error && (
            <p role="alert" className="rounded-md border border-bad/40 bg-bad/10 p-2 text-xs text-bad">
              {view.error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-primary min-h-11 lg:min-h-0"
              disabled={!canValidate}
              onClick={() => file && void validate(file, password, protectedFile ? passphrase : undefined).then(() => setPassword(""))}
            >
              <Upload size={14} aria-hidden="true" /> {view.canRetryValidation ? "Validar de nuevo" : "Validar archivo"}
            </button>
            {(working || view.status === "validated" || view.canRetryValidation) && view.status !== "applying" && (
              <button type="button" className="btn-secondary min-h-11 lg:min-h-0" onClick={() => void cancel()}>
                <X size={14} aria-hidden="true" /> Cancelar
              </button>
            )}
          </div>
        </>
      )}
      {summary && view.status !== "done" && (
        <div ref={summaryRef} tabIndex={-1} role="region" aria-label="Resumen del respaldo" className="flex flex-col gap-3 rounded-md bg-surface p-3 text-xs outline-none">
          <p>
            Creado el {summary.createdAt ? formatDate(summary.createdAt) : "—"} con la versión {summary.appVersion}
            {summary.relation === "older" ? ". Es más antiguo: se actualizará al restaurar." : "."}
          </p>
          <ul className="flex flex-col gap-1">
            <li>
              Ahora: {summary.current?.clients ?? 0} clientes, {summary.current?.users ?? 0} usuarios, {summary.current?.uploads ?? 0} documentos
            </li>
            <li className="font-bold">
              Respaldo: {summary.tables?.clients ?? 0} clientes, {summary.tables?.users ?? 0} usuarios, {summary.uploads?.count ?? 0} documentos
            </li>
          </ul>
          <div>
            <span className="label">Administradores del respaldo</span>
            <ul>
              {(summary.activeAdmins ?? []).map((admin) => (
                <li key={admin.email}>
                  {admin.name} <span className="font-mono text-muted">{admin.email}</span>
                </li>
              ))}
            </ul>
          </div>
          {(summary.warnings ?? []).some((w) => w.code === "missingReferenced") && (
            <p className="rounded-md border border-warn/40 bg-warn/10 p-2">El respaldo menciona documentos que no contiene; esos documentos no se restaurarán.</p>
          )}
          {importerMissing && (
            <div className="flex flex-col gap-2 rounded-md border border-warn/40 bg-warn/10 p-2">
              <p>Su cuenta no es administrador activo en este respaldo. Después de restaurar deberá iniciar sesión con una de las cuentas de la lista.</p>
              <label className="flex min-h-11 items-center gap-2 font-bold">
                <input type="checkbox" className="h-4 w-4 accent-brand" checked={acknowledge} onChange={(e) => setAcknowledge(e.target.checked)} />
                Entiendo que mi cuenta puede dejar de existir
              </label>
            </div>
          )}
          <div className="flex flex-col gap-2 rounded-md border border-bad/40 bg-bad/10 p-3">
            <p className="flex items-start gap-2 font-bold text-bad">
              <ShieldAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              Esto reemplaza TODOS los datos actuales. Se guardará una copia automática de los datos actuales en el servidor.
            </p>
            <p className="text-[11px]">Pida a su equipo que no guarde cambios durante unos segundos.</p>
            <label className="block">
              <span className="label">Escriba {CONFIRM_WORD} para confirmar</span>
              <input className="field" autoComplete="off" value={word} onChange={(e) => setWord(e.target.value)} />
            </label>
            <label className="block">
              <span className="label">Su contraseña actual para restaurar</span>
              <input className="field" type="password" autoComplete="current-password" value={applyPassword} onChange={(e) => setApplyPassword(e.target.value)} />
            </label>
            <button
              type="button"
              className="inline-flex min-h-11 items-center justify-center rounded-md bg-bad px-4 py-2 text-xs font-bold text-white disabled:opacity-40 lg:min-h-0"
              disabled={!canApply}
              onClick={() => void apply(applyPassword, word, acknowledge)}
            >
              {view.status === "applying" ? "Restaurando..." : "Restaurar y reemplazar"}
            </button>
          </div>
        </div>
      )}
      {view.status === "done" && view.result && (
        <div ref={resultRef} tabIndex={-1} role="status" className="flex flex-col gap-2 rounded-md bg-okbg p-3 text-xs text-ok outline-none">
          <p className="flex items-center gap-1 font-bold">
            <Check size={14} aria-hidden="true" /> Restauración completa
          </p>
          <p>
            Se restauraron {view.result.restored.clients} clientes, {view.result.restored.users} usuarios y {view.result.restored.uploads} documentos. Los datos anteriores quedaron
            en la copia {view.result.safetyCopy}.
          </p>
          <Link href="/login" className="btn-primary min-h-11 self-start lg:min-h-0">
            Iniciar sesión
          </Link>
        </div>
      )}
    </section>
  );
}

function SafetyList({ copies }: { copies: SafetyCopyInfo[] }) {
  return (
    <section className="panel min-w-0 lg:col-span-2" aria-labelledby="backup-safety-title">
      <h2 id="backup-safety-title" className="section-bar">
        Copias de seguridad previas a una restauración
      </h2>
      {copies.length === 0 ? (
        <p className="text-xs text-muted">Aún no hay copias previas.</p>
      ) : (
        <ul className="flex flex-col gap-2 text-xs">
          {copies.map((copy) => (
            <li key={copy.name} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface px-3 py-2">
              <span className="font-mono font-bold">{copy.name}</span>
              <span className="text-muted">
                {formatDate(copy.createdAt)} · {formatSize(copy.bytes)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[11px] text-muted">Restaurar una de estas copias es un paso manual descrito en el README.</p>
    </section>
  );
}

export function BackupPanel() {
  const [copies, setCopies] = useState<SafetyCopyInfo[]>([]);
  useEffect(() => {
    ApiClient.listSafetyBackups()
      .then(setCopies)
      .catch((error: unknown) => console.error("safety copies failed", error));
  }, []);

  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-sm font-bold">Respaldo</h2>
      <div className="grid gap-4 lg:grid-cols-2">
        <ExportCard />
        <ImportCard />
        <SafetyList copies={copies} />
      </div>
    </div>
  );
}
