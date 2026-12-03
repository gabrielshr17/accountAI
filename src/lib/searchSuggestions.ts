import { cleanRnc } from "./rnc";

export const RECENTS_KEY = "accountai.recentClients";
export const MAX_RECENTS = 10;
export const MAX_MATCHES = 8;
export const MAX_SUGGESTIONS = 6;

export interface SearchableClient {
  id: string;
  name: string;
  rnc: string;
  company: { partners: { cedula: string }[] };
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type HighlightMove = "next" | "previous" | "first" | "last";

export type SuggestionHeading = "Recientes" | "Clientes" | "Resultados";

export function matchClients<T extends SearchableClient>(clients: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const digits = cleanRnc(q);
  return clients
    .filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (digits.length > 0 && cleanRnc(c.rnc).includes(digits)) ||
        c.company.partners.some((p) => digits.length > 0 && cleanRnc(p.cedula).includes(digits)),
    )
    .slice(0, MAX_MATCHES);
}

function recentClients<T extends SearchableClient>(clients: readonly T[], recents: readonly string[]): T[] {
  const byId = new Map(clients.map((c) => [c.id, c]));
  const found: T[] = [];
  for (const id of recents) {
    const match = byId.get(id);
    if (match) found.push(match);
    if (found.length === MAX_SUGGESTIONS) break;
  }
  return found;
}

export function pickSuggestions<T extends SearchableClient>(clients: readonly T[], recents: readonly string[], query: string): T[] {
  if (query.trim()) return matchClients(clients, query);
  const fromRecents = recentClients(clients, recents);
  if (fromRecents.length > 0) return fromRecents;
  return [...clients].sort((a, b) => a.name.localeCompare(b.name, "es")).slice(0, MAX_SUGGESTIONS);
}

export function suggestionHeading(query: string, recents: readonly string[], clients: readonly SearchableClient[]): SuggestionHeading {
  if (query.trim()) return "Resultados";
  return recentClients(clients, recents).length > 0 ? "Recientes" : "Clientes";
}

export function updateRecents(recents: readonly string[], id: string): string[] {
  return [id, ...recents.filter((existing) => existing !== id)].slice(0, MAX_RECENTS);
}

export function loadRecents(storage: StorageLike | null): string[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(RECENTS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is string => typeof entry === "string").slice(0, MAX_RECENTS);
  } catch (error) {
    console.error("recent clients unavailable", error);
    return [];
  }
}

export function saveRecents(storage: StorageLike | null, recents: readonly string[]): void {
  if (!storage) return;
  try {
    storage.setItem(RECENTS_KEY, JSON.stringify(recents.slice(0, MAX_RECENTS)));
  } catch (error) {
    console.error("recent clients could not be saved", error);
  }
}

export function browserStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch (error) {
    console.error("local storage unavailable", error);
    return null;
  }
}

export function recordRecentClient(id: string): void {
  const storage = browserStorage();
  saveRecents(storage, updateRecents(loadRecents(storage), id));
}

export function moveHighlight(current: number, count: number, move: HighlightMove): number {
  if (count <= 0) return -1;
  if (move === "first") return 0;
  if (move === "last") return count - 1;
  if (move === "next") return current < 0 ? 0 : (current + 1) % count;
  return current < 0 ? count - 1 : (current - 1 + count) % count;
}
