"use client";

import { PortalChip } from "./PortalChip";
import { SecretField } from "./SecretField";
import { fieldInputProps, getCustomValue, setCustomValue, type CustomValues } from "@/lib/customAccess";
import type { AccessType } from "@/lib/types";

interface Props {
  accessType: AccessType;
  custom: CustomValues | undefined;
  onChange: (next: CustomValues) => void;
}

export function CustomAccessCard({ accessType, custom, onChange }: Props) {
  return (
    <section className="panel @container mb-4 min-w-0 break-inside-avoid" aria-label={accessType.name}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="section-bar">{accessType.name}</h2>
        {accessType.url ? <PortalChip portal={accessType} /> : null}
      </div>
      <div className="grid gap-3 @md:grid-cols-2">
        {accessType.fields.map((field) => {
          const input = fieldInputProps(field.kind);
          return (
            <SecretField
              key={field.key}
              label={field.label}
              secret={input.secret}
              type={input.type}
              inputMode={input.inputMode}
              value={getCustomValue(custom, accessType.id, field.key)}
              onChange={(value) => onChange(setCustomValue(custom, accessType.id, field.key, value))}
            />
          );
        })}
      </div>
    </section>
  );
}
