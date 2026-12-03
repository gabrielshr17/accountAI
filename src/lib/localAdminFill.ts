export interface LocalAdminPresentationInput {
  current: string;
  autofilled: string | null;
  dgii: string | null;
}

export interface LocalAdminPresentation {
  note: boolean;
  offer: boolean;
}

export function shouldFillLocalAdmin(current: string): boolean {
  return current.trim() === "";
}

export function clearAutofilledLocalAdmin(current: string, autofilled: string | null): string {
  return autofilled !== null && current === autofilled ? "" : current;
}

export function localAdminPresentation({ current, autofilled, dgii }: LocalAdminPresentationInput): LocalAdminPresentation {
  if (dgii === null) return { note: false, offer: false };
  const note = autofilled !== null && current === autofilled && current !== "";
  const offer = !note && current.trim() !== "" && current !== dgii && dgii !== "";
  return { note, offer };
}
