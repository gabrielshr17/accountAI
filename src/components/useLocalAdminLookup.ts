"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiClient, ApiError } from "@/lib/apiClient";
import { validateRnc } from "@/lib/rnc";
import { LOOKUP_DEBOUNCE_MS } from "./useRncLookup";

export type LocalAdminLookupState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "found"; localAdmin: string }
  | { kind: "not_found" }
  | { kind: "no_local_admin" }
  | { kind: "unavailable" }
  | { kind: "limited" };

interface Settled {
  id: string;
  state: LocalAdminLookupState;
}

interface Options {
  rnc: string;
  active: boolean;
  onFound: (localAdmin: string) => void;
}

export function useLocalAdminLookup({ rnc, active, onFound }: Options): { state: LocalAdminLookupState; retry: () => void } {
  const [settled, setSettled] = useState<Settled | null>(null);
  const [attempt, setAttempt] = useState(0);
  const refreshRnc = useRef<string | null>(null);
  const onFoundRef = useRef(onFound);
  const valid = validateRnc(rnc);

  useEffect(() => {
    onFoundRef.current = onFound;
  });

  useEffect(() => {
    if (!active || !valid) return;
    const controller = new AbortController();
    const refresh = refreshRnc.current === rnc;
    refreshRnc.current = null;
    const timer = window.setTimeout(() => {
      ApiClient.lookupLocalAdmin(rnc, controller.signal, { refresh })
        .then((result) => {
          if (controller.signal.aborted) return;
          if (result.state === "found") {
            setSettled({ id: rnc, state: { kind: "found", localAdmin: result.localAdmin } });
            onFoundRef.current(result.localAdmin);
          } else setSettled({ id: rnc, state: { kind: result.state } });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          console.error("local admin lookup failed", error);
          if (error instanceof ApiError && error.status === 429) setSettled({ id: rnc, state: { kind: "limited" } });
          else setSettled({ id: rnc, state: { kind: "unavailable" } });
        });
    }, LOOKUP_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [rnc, active, valid, attempt]);

  const retryLookup = useCallback(() => {
    setSettled(null);
    refreshRnc.current = rnc;
    setAttempt((previous) => previous + 1);
  }, [rnc]);

  if (!active || !valid) return { state: { kind: "idle" }, retry: retryLookup };
  if (settled && settled.id === rnc) return { state: settled.state, retry: retryLookup };
  return { state: { kind: "loading" }, retry: retryLookup };
}
