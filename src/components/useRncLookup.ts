"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiClient, ApiError } from "@/lib/apiClient";
import { validateRnc } from "@/lib/rnc";
import type { RncRecord } from "@/lib/types";

export const LOOKUP_DEBOUNCE_MS = 300;

export type RncLookupState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "found"; record: RncRecord }
  | { kind: "not_found" }
  | { kind: "unavailable"; reason: "loading" | "not_loaded" | "failed" }
  | { kind: "limited"; message: string };

interface Settled {
  id: string;
  state: RncLookupState;
}

interface Options {
  rnc: string;
  active: boolean;
  onFound: (record: RncRecord) => void;
}

export function useRncLookup({ rnc, active, onFound }: Options): { state: RncLookupState; retry: () => void } {
  const [settled, setSettled] = useState<Settled | null>(null);
  const [attempt, setAttempt] = useState(0);
  const onFoundRef = useRef(onFound);
  const valid = validateRnc(rnc);

  useEffect(() => {
    onFoundRef.current = onFound;
  });

  useEffect(() => {
    if (!active || !valid) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      ApiClient.lookupRnc(rnc, controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;
          if (result.state === "found") {
            setSettled({ id: rnc, state: { kind: "found", record: result.record } });
            onFoundRef.current(result.record);
          } else if (result.state === "not_found") setSettled({ id: rnc, state: { kind: "not_found" } });
          else setSettled({ id: rnc, state: { kind: "unavailable", reason: result.reason } });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          console.error("rnc lookup failed", error);
          if (error instanceof ApiError && error.status === 429) setSettled({ id: rnc, state: { kind: "limited", message: error.message } });
          else setSettled({ id: rnc, state: { kind: "unavailable", reason: "failed" } });
        });
    }, LOOKUP_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [rnc, active, valid, attempt]);

  const retry = useCallback(() => {
    setSettled(null);
    setAttempt((n) => n + 1);
  }, []);

  if (!active || !valid) return { state: { kind: "idle" }, retry };
  if (settled && settled.id === rnc) return { state: settled.state, retry };
  return { state: { kind: "loading" }, retry };
}
