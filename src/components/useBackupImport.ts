"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiClient } from "@/lib/apiClient";
import { uploadInChunks } from "@/lib/backup/chunkUploader";
import type { BackupOperationStatus, BackupRestoreResult } from "@/lib/types";

const POLL_MS = 600;

const FAILED = "No se pudo validar el respaldo. Intente de nuevo.";

export type ImportStatus = "idle" | "uploading" | "validating" | "validated" | "applying" | "done";

export interface ImportView {
  status: ImportStatus;
  percent: number;
  phase: string;
  error: string;
  summary: BackupOperationStatus | null;
  result: BackupRestoreResult | null;
  canRetryValidation: boolean;
}

const INITIAL: ImportView = { status: "idle", percent: 0, phase: "", error: "", summary: null, result: null, canRetryValidation: false };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function isProtectedArchive(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  return head.length === 4 && String.fromCharCode(head[0] ?? 0, head[1] ?? 0, head[2] ?? 0, head[3] ?? 0) === "AIBK";
}

export function useBackupImport(): {
  view: ImportView;
  validate: (file: File, password: string, passphrase?: string) => Promise<void>;
  apply: (password: string, confirmation: string, acknowledge: boolean) => Promise<void>;
  cancel: () => Promise<void>;
  reset: () => void;
} {
  const [view, setView] = useState<ImportView>(INITIAL);
  const operation = useRef<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      controller.current?.abort();
    };
  }, []);

  const patch = useCallback((next: Partial<ImportView>): void => {
    if (alive.current) setView((current) => ({ ...current, ...next }));
  }, []);

  const watch = useCallback(
    async (id: string): Promise<void> => {
      while (alive.current && operation.current === id) {
        const status = await ApiClient.getBackupOperation(id);
        if (!alive.current || operation.current !== id) return;
        if (status.state === "validated") {
          patch({ status: "validated", percent: 100, phase: "", summary: status, error: "", canRetryValidation: false });
          return;
        }
        if (status.state === "receiving") {
          patch({ status: "idle", percent: 0, phase: "", error: status.error ?? FAILED, canRetryValidation: true });
          return;
        }
        if (status.state === "failed" || status.state === "expired" || status.state === "cancelled") {
          operation.current = null;
          patch({ status: "idle", percent: 0, phase: "", error: status.error ?? FAILED, canRetryValidation: false });
          return;
        }
        patch({ status: "validating", percent: status.bytesTotal > 0 ? Math.min(99, Math.round((status.bytesDone / status.bytesTotal) * 100)) : 0, phase: status.phase });
        await sleep(POLL_MS);
      }
    },
    [patch],
  );

  const validate = useCallback(
    async (file: File, password: string, passphrase?: string): Promise<void> => {
      patch({ error: "", summary: null, result: null });
      try {
        if (!operation.current) {
          patch({ status: "uploading", percent: 0, phase: "Subiendo el archivo" });
          const started = await ApiClient.startBackupImport(password, file.size);
          operation.current = started.operationId;
          controller.current = new AbortController();
          await uploadInChunks({
            file,
            chunkBytes: started.chunkBytes,
            signal: controller.current.signal,
            send: (offset, chunk, signal) => ApiClient.uploadBackupChunk(started.operationId, offset, chunk, signal),
            onProgress: (done, total) => patch({ percent: Math.round((done / total) * 100) }),
          });
        }
        const id = operation.current;
        if (!id) return;
        patch({ status: "validating", percent: 0, phase: "Validando el respaldo" });
        await ApiClient.validateBackupImport(id, passphrase);
        await watch(id);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        console.error("backup import failed", error);
        const id = operation.current;
        const refused = error instanceof Error && "status" in error && [400, 403].includes(Number((error as { status: number }).status));
        if (id && refused && (error as Error).message.includes("frase de contraseña")) patch({ status: "idle", error: (error as Error).message, canRetryValidation: true });
        else {
          if (id) ApiClient.cancelBackupOperation(id).catch((cancelError: unknown) => console.error("backup cancel failed", cancelError));
          operation.current = null;
          patch({ status: "idle", percent: 0, phase: "", error: error instanceof Error ? error.message : FAILED, canRetryValidation: false });
        }
      }
    },
    [patch, watch],
  );

  const apply = useCallback(
    async (password: string, confirmation: string, acknowledge: boolean): Promise<void> => {
      const id = operation.current;
      if (!id) return;
      patch({ status: "applying", error: "", phase: "Restaurando" });
      try {
        const result = await ApiClient.applyBackupImport(id, password, confirmation, acknowledge);
        operation.current = null;
        patch({ status: "done", result, summary: null, phase: "" });
      } catch (error) {
        console.error("backup apply failed", error);
        patch({ status: "validated", error: error instanceof Error ? error.message : "No se pudo restaurar" });
      }
    },
    [patch],
  );

  const cancel = useCallback(async (): Promise<void> => {
    controller.current?.abort();
    const id = operation.current;
    operation.current = null;
    setView(INITIAL);
    if (!id) return;
    try {
      await ApiClient.cancelBackupOperation(id);
    } catch (error) {
      console.error("backup cancel failed", error);
    }
  }, []);

  const reset = useCallback(() => {
    operation.current = null;
    setView(INITIAL);
  }, []);

  return { view, validate, apply, cancel, reset };
}
