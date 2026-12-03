"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiClient } from "@/lib/apiClient";

const POLL_MS = 600;

const FAILED = "No se pudo generar el respaldo. Intente de nuevo.";

export type ExportState = { kind: "idle" } | { kind: "preparing"; percent: number; phase: string } | { kind: "ready"; filename: string } | { kind: "error"; message: string };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function startDownload(url: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function useBackupExport(): { state: ExportState; start: (password: string, passphrase?: string) => Promise<void>; cancel: () => Promise<void>; reset: () => void } {
  const [state, setState] = useState<ExportState>({ kind: "idle" });
  const operation = useRef<string | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const start = useCallback(async (password: string, passphrase?: string): Promise<void> => {
    setState({ kind: "preparing", percent: 0, phase: "Preparando la base de datos" });
    try {
      const { operationId } = await ApiClient.startBackupExport(password, passphrase);
      operation.current = operationId;
      while (alive.current && operation.current === operationId) {
        const status = await ApiClient.getBackupOperation(operationId);
        if (!alive.current || operation.current !== operationId) return;
        if (status.state === "ready") {
          startDownload(ApiClient.backupExportFileUrl(operationId));
          setState({ kind: "ready", filename: status.filename ?? "" });
          return;
        }
        if (status.state === "failed" || status.state === "expired" || status.state === "cancelled") {
          setState({ kind: "error", message: status.error ?? FAILED });
          return;
        }
        setState({
          kind: "preparing",
          percent: status.bytesTotal > 0 ? Math.min(99, Math.round((status.bytesDone / status.bytesTotal) * 100)) : 0,
          phase: status.phase || "Preparando el respaldo",
        });
        await sleep(POLL_MS);
      }
    } catch (error) {
      console.error("backup export failed", error);
      if (alive.current) setState({ kind: "error", message: error instanceof Error ? error.message : FAILED });
    }
  }, []);

  const cancel = useCallback(async (): Promise<void> => {
    const id = operation.current;
    operation.current = null;
    setState({ kind: "idle" });
    if (!id) return;
    try {
      await ApiClient.cancelBackupOperation(id);
    } catch (error) {
      console.error("backup cancel failed", error);
    }
  }, []);

  const reset = useCallback(() => {
    operation.current = null;
    setState({ kind: "idle" });
  }, []);

  return { state, start, cancel, reset };
}
