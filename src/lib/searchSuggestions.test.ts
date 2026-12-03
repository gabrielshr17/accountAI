import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_RECENTS,
  RECENTS_KEY,
  loadRecents,
  matchClients,
  moveHighlight,
  pickSuggestions,
  saveRecents,
  suggestionHeading,
  updateRecents,
  type SearchableClient,
  type StorageLike,
} from "./searchSuggestions";

function client(id: string, name: string, rnc = "101000001", cedulas: string[] = []): SearchableClient {
  return { id, name, rnc, company: { partners: cedulas.map((cedula) => ({ cedula })) } };
}

function many(count: number): SearchableClient[] {
  return Array.from({ length: count }, (_, i) => client(`c${i}`, `Cliente ${String(i).padStart(2, "0")}`, `1010000${String(i).padStart(2, "0")}`));
}

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

afterEach(() => vi.restoreAllMocks());

describe("matchClients", () => {
  const list = [client("a", "Alfa SRL", "101111111"), client("b", "Beta SRL", "202222222", ["00112345678"]), client("c", "Gamma SA", "303333333")];

  it("matches by name ignoring case", () => {
    expect(matchClients(list, "ALFA").map((c) => c.id)).toEqual(["a"]);
  });

  it("matches by RNC digits ignoring punctuation", () => {
    expect(matchClients(list, "2-02222").map((c) => c.id)).toEqual(["b"]);
  });

  it("matches by partner cedula", () => {
    expect(matchClients(list, "001-1234567").map((c) => c.id)).toEqual(["b"]);
  });

  it("returns nothing for an empty or blank query", () => {
    expect(matchClients(list, "   ")).toEqual([]);
  });

  it("caps results at 8", () => {
    expect(matchClients(many(20), "cliente")).toHaveLength(8);
  });

  it("does not match digits against names with no digit query", () => {
    expect(matchClients(list, "zzz")).toEqual([]);
  });
});

describe("pickSuggestions", () => {
  it("uses recents in order, up to 6, for an empty query", () => {
    const clients = many(10);
    const picked = pickSuggestions(clients, ["c9", "c3", "c1", "c0", "c2", "c4", "c5"], "");
    expect(picked.map((c) => c.id)).toEqual(["c9", "c3", "c1", "c0", "c2", "c4"]);
  });

  it("skips recent ids that no longer exist", () => {
    const clients = many(3);
    const picked = pickSuggestions(clients, ["gone", "c2", "c0"], "");
    expect(picked.map((c) => c.id)).toEqual(["c2", "c0"]);
  });

  it("falls back to the first 6 clients by name when there are no recents", () => {
    const clients = [client("z", "Zeta"), client("a", "Alfa"), ...many(8)];
    const picked = pickSuggestions(clients, [], "");
    expect(picked).toHaveLength(6);
    expect(picked[0].id).toBe("a");
  });

  it("falls back to clients when every recent is gone", () => {
    const clients = many(2);
    expect(pickSuggestions(clients, ["gone"], "").map((c) => c.id)).toEqual(["c0", "c1"]);
  });

  it("returns matches when there is a query", () => {
    const clients = many(3);
    expect(pickSuggestions(clients, ["c0"], "cliente 02").map((c) => c.id)).toEqual(["c2"]);
  });

  it("returns an empty list with zero clients", () => {
    expect(pickSuggestions([], [], "")).toEqual([]);
  });
});

describe("suggestionHeading", () => {
  it("is Resultados while typing", () => {
    expect(suggestionHeading("abc", ["x"], many(2))).toBe("Resultados");
  });

  it("is Recientes when recents resolve to existing clients", () => {
    expect(suggestionHeading("", ["c0"], many(2))).toBe("Recientes");
  });

  it("is Clientes when recents are empty or stale", () => {
    expect(suggestionHeading("", [], many(2))).toBe("Clientes");
    expect(suggestionHeading("", ["gone"], many(2))).toBe("Clientes");
  });
});

describe("updateRecents", () => {
  it("puts the newest id first", () => {
    expect(updateRecents(["a", "b"], "c")).toEqual(["c", "a", "b"]);
  });

  it("dedupes by moving an existing id to the front", () => {
    expect(updateRecents(["a", "b", "c"], "c")).toEqual(["c", "a", "b"]);
  });

  it("caps the list at 10", () => {
    const ids = Array.from({ length: MAX_RECENTS }, (_, i) => `id${i}`);
    const next = updateRecents(ids, "new");
    expect(next).toHaveLength(MAX_RECENTS);
    expect(next[0]).toBe("new");
    expect(next).not.toContain("id9");
  });
});

describe("loadRecents and saveRecents", () => {
  it("round trips ids", () => {
    const storage = memoryStorage();
    saveRecents(storage, ["a", "b"]);
    expect(storage.data[RECENTS_KEY]).toBe(JSON.stringify(["a", "b"]));
    expect(loadRecents(storage)).toEqual(["a", "b"]);
  });

  it("returns an empty list when nothing is stored", () => {
    expect(loadRecents(memoryStorage())).toEqual([]);
  });

  it("returns an empty list for invalid JSON", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(loadRecents(memoryStorage({ [RECENTS_KEY]: "{oops" }))).toEqual([]);
    expect(error).toHaveBeenCalled();
  });

  it("drops non-string entries", () => {
    expect(loadRecents(memoryStorage({ [RECENTS_KEY]: JSON.stringify(["a", 3, null, "b"]) }))).toEqual(["a", "b"]);
  });

  it("returns an empty list when the stored value is not an array", () => {
    expect(loadRecents(memoryStorage({ [RECENTS_KEY]: JSON.stringify({ a: 1 }) }))).toEqual([]);
  });

  it("returns an empty list and logs when storage is null", () => {
    expect(loadRecents(null)).toEqual([]);
  });

  it("returns an empty list and logs when getItem throws", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const storage: StorageLike = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => undefined,
    };
    expect(loadRecents(storage)).toEqual([]);
    expect(error).toHaveBeenCalled();
  });

  it("does not throw and logs when setItem throws", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const storage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(() => saveRecents(storage, ["a"])).not.toThrow();
    expect(error).toHaveBeenCalled();
  });
});

describe("moveHighlight", () => {
  it("moves forward and wraps to the first", () => {
    expect(moveHighlight(0, 3, "next")).toBe(1);
    expect(moveHighlight(2, 3, "next")).toBe(0);
  });

  it("moves back and wraps to the last", () => {
    expect(moveHighlight(1, 3, "previous")).toBe(0);
    expect(moveHighlight(0, 3, "previous")).toBe(2);
  });

  it("starts at the first on next and the last on previous when nothing is highlighted", () => {
    expect(moveHighlight(-1, 3, "next")).toBe(0);
    expect(moveHighlight(-1, 3, "previous")).toBe(2);
  });

  it("jumps to the first and last with home and end", () => {
    expect(moveHighlight(1, 4, "first")).toBe(0);
    expect(moveHighlight(1, 4, "last")).toBe(3);
  });

  it("returns -1 for an empty list", () => {
    expect(moveHighlight(-1, 0, "next")).toBe(-1);
    expect(moveHighlight(0, 0, "last")).toBe(-1);
  });
});
