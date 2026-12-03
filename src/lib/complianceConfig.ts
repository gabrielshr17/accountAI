import type { ObligationId } from "./types";

export const COMPLIANCE_TIME_ZONE = "America/Santo_Domingo";

export const DUE_MONTH_OFFSET = 1;

export const DGII_DUE_DAY = 20;

export const TSS_DUE_DAY = 3;

export const INFOTEP_DUE_DAY = 3;

export interface ObligationDefinition {
  id: ObligationId;
  label: string;
  verb: string;
  dueDay: number;
}

export const OBLIGATIONS: readonly ObligationDefinition[] = [
  { id: "DGII", label: "DGII", verb: "declarado", dueDay: DGII_DUE_DAY },
  { id: "TSS", label: "TSS", verb: "enviado", dueDay: TSS_DUE_DAY },
  { id: "INFOTEP", label: "INFOTEP", verb: "enviado", dueDay: INFOTEP_DUE_DAY },
];

export const MIN_YEAR = 2020;

export const MAX_YEAR = 2099;

export const MAX_REFERENCE_LENGTH = 60;

export const MAX_NOTE_LENGTH = 500;

export const MAX_BODY_BYTES = 4096;

export const MAX_COMPANY_NAME_LENGTH = 80;
