"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { copyToClipboard } from "@/lib/clipboard";

interface ToastApi {
  notify: (message: string) => void;
  copy: (text: string) => Promise<boolean>;
}

const ToastContext = createContext<ToastApi>({ notify: () => undefined, copy: async () => false });

export function useToast(): ToastApi {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const notify = useCallback((text: string) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    setMessage(text);
    timer.current = window.setTimeout(() => setMessage(null), 1800);
  }, []);

  const copy = useCallback(
    async (text: string) => {
      const copied = await copyToClipboard(text);
      if (text !== "") notify(copied ? "¡Copiado!" : "No se pudo copiar");
      return copied;
    },
    [notify],
  );

  return (
    <ToastContext.Provider value={{ notify, copy }}>
      {children}
      {message && (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-line bg-card px-4 py-3 text-sm font-semibold shadow-xl"
        >
          <Check size={16} className="text-ok" />
          {message}
        </div>
      )}
    </ToastContext.Provider>
  );
}
