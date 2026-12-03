import type { ClientInput } from "./types";

function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, nested: unknown) => {
    if (nested === null || typeof nested !== "object" || Array.isArray(nested)) return nested;
    const record = nested as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, record[key]]),
    );
  });
}

const SEPARATELY_SAVED_CARD_KEYS = ["serial", "codes", "sourceAttachmentId"] as const;

function withoutSeparatelySavedCard(input: ClientInput) {
  const card: Record<string, unknown> = { ...input.credentials.card };
  for (const key of SEPARATELY_SAVED_CARD_KEYS) {
    delete card[key];
  }
  return { ...input, credentials: { ...input.credentials, card } };
}

export function isDraftDirty(saved: ClientInput, draft: ClientInput): boolean {
  return stableStringify(withoutSeparatelySavedCard(saved)) !== stableStringify(withoutSeparatelySavedCard(draft));
}
