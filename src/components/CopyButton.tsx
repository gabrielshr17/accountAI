"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { useToast } from "./Toast";

const CONFIRM_MS = 1800;

interface Props {
  value: string;
  label: string;
  className?: string;
}

export function CopyButton({ value, label, className = "" }: Props) {
  const { copy } = useToast();
  const [done, setDone] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  if (value === "") return null;

  async function onClick(): Promise<void> {
    const copied = await copy(value);
    if (!copied) return;
    setDone(true);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setDone(false), CONFIRM_MS);
  }

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-md bg-card text-muted hover:text-brand-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand lg:min-h-0 lg:min-w-0 lg:p-1.5 ${className}`}
      onClick={() => void onClick()}
    >
      {done ? <Check size={14} className="text-ok" aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
    </button>
  );
}
