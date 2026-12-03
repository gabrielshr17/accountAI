import type { AccessFieldKind } from "./types";

export type CustomValues = Record<string, Record<string, string>>;

export interface FieldInputProps {
  secret: boolean;
  type: "text" | "email" | "tel" | "url";
  inputMode: "text" | "email" | "tel" | "url";
}

export function getCustomValue(custom: CustomValues | undefined, typeId: string, key: string): string {
  return custom?.[typeId]?.[key] ?? "";
}

export function setCustomValue(custom: CustomValues | undefined, typeId: string, key: string, value: string): CustomValues {
  const current = custom ?? {};
  return { ...current, [typeId]: { ...current[typeId], [key]: value } };
}

export function fieldInputProps(kind: AccessFieldKind): FieldInputProps {
  switch (kind) {
    case "secret":
      return { secret: true, type: "text", inputMode: "text" };
    case "email":
      return { secret: false, type: "email", inputMode: "email" };
    case "phone":
      return { secret: false, type: "tel", inputMode: "tel" };
    case "url":
      return { secret: false, type: "url", inputMode: "url" };
    default:
      return { secret: false, type: "text", inputMode: "text" };
  }
}
