"use client";

import { useId, useState } from "react";
import { Copy, ExternalLink, Eye, EyeOff } from "lucide-react";
import { useToast } from "./Toast";

interface Props {
  label: string;
  value: string;
  onChange: (value: string) => void;
  secret?: boolean;
  mono?: boolean;
  href?: string;
  placeholder?: string;
  type?: "text" | "email" | "tel" | "url";
  inputMode?: "text" | "email" | "tel" | "url";
}

export function SecretField({ label, value, onChange, secret = false, mono = false, href, placeholder, type = "text", inputMode }: Props) {
  const [revealed, setRevealed] = useState(false);
  const { copy } = useToast();
  const hidden = secret && !revealed;
  const inputId = useId();

  return (
    <div className="block min-w-0 flex-1">
      <label htmlFor={inputId} className="label">
        {label}
      </label>
      <span className="field flex items-center justify-between gap-2 !py-0 !pr-1">
        <input
          id={inputId}
          type={hidden ? "password" : type}
          inputMode={inputMode}
          value={value}
          placeholder={placeholder}
          autoComplete="off"
          onChange={(e) => onChange(e.target.value)}
          className={`min-h-11 min-w-0 flex-1 bg-transparent py-2 outline-none lg:min-h-0 ${mono ? "font-mono" : ""}`}
        />
        <span className="flex items-center">
          {secret && (
            <button type="button" className="icon-btn" aria-label={revealed ? "Ocultar" : "Revelar"} onClick={() => setRevealed((r) => !r)}>
              {revealed ? <EyeOff size={12} /> : <Eye size={12} />}
            </button>
          )}
          <button type="button" className="icon-btn" aria-label={`Copiar ${label}`} onClick={() => void copy(value)}>
            <Copy size={12} />
          </button>
          {href && (
            <a className="icon-btn" href={href} target="_blank" rel="noopener noreferrer" aria-label="Abrir portal">
              <ExternalLink size={12} />
            </a>
          )}
        </span>
      </span>
    </div>
  );
}
