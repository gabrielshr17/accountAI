"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, TriangleAlert } from "lucide-react";
import { copyToClipboard } from "@/lib/clipboard";

export type ToastKind = "ok" | "error";

interface ToastApi {
  notify: (message: string, kind?: ToastKind) => void;
  copy: (text: string) => Promise<boolean>;
}

const ToastContext = createContext<ToastApi>({ notify: () => undefined, copy: async () => false });

const OK_DURATION_MS = 1800;
const ERROR_DURATION_MS = 5000;

export function useToast(): ToastApi {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<{ text: string; kind: ToastKind } | null>(null);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const notify = useCallback((text: string, kind: ToastKind = "ok") => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    setMessage({ text, kind });
    timer.current = window.setTimeout(() => setMessage(null), kind === "error" ? ERROR_DURATION_MS : OK_DURATION_MS);
  }, []);

  const copy = useCallback(
    async (text: string) => {
      const copied = await copyToClipboard(text);
      if (text !== "") notify(copied ? "¡Copiado!" : "No se pudo copiar", copied ? "ok" : "error");
      return copied;
    },
    [notify],
  );

  return (
    <ToastContext.Provider value={{ notify, copy }}>
      {children}
      {message && (
        <div
          role={message.kind === "error" ? "alert" : "status"}
          className={`fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-lg border bg-card px-4 py-3 text-sm font-semibold shadow-xl ${message.kind === "error" ? "border-bad/40" : "border-line"}`}
        >
          {message.kind === "error" ? <TriangleAlert size={16} className="shrink-0 text-bad" /> : <Check size={16} className="text-ok" />}
          {message.text}
        </div>
      )}
    </ToastContext.Provider>
  );
}
