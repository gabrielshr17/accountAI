const STORED_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const MAX_ENTRY_NAME_BYTES = 200;

const UPLOADS_PREFIX = "uploads/";

export type EntryKind = { kind: "db" } | { kind: "manifest" } | { kind: "upload"; storedName: string };

export function isValidStoredName(name: string): boolean {
  return STORED_NAME.test(name);
}

export function classifyEntry(name: string): EntryKind | null {
  if (Buffer.byteLength(name, "utf8") > MAX_ENTRY_NAME_BYTES) return null;
  if (name === "accountai.db") return { kind: "db" };
  if (name === "manifest.json") return { kind: "manifest" };
  if (!name.startsWith(UPLOADS_PREFIX)) return null;
  const storedName = name.slice(UPLOADS_PREFIX.length);
  return isValidStoredName(storedName) ? { kind: "upload", storedName } : null;
}

export function foldEntryName(name: string): string {
  return name.toLowerCase();
}
