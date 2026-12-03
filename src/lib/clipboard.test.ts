import { afterEach, describe, expect, it, vi } from "vitest";
import { copyToClipboard } from "./clipboard";

interface FakeTextarea {
  value: string;
  style: Record<string, string>;
  setAttribute: (name: string, value: string) => void;
  focus: () => void;
  select: () => void;
  setSelectionRange: (start: number, end: number) => void;
  remove: () => void;
}

function stubDocument(execResult: boolean): { copied: string[]; appended: number } {
  const state = { copied: [] as string[], appended: 0 };
  const textarea: FakeTextarea = {
    value: "",
    style: {},
    setAttribute: () => undefined,
    focus: () => undefined,
    select: () => undefined,
    setSelectionRange: () => undefined,
    remove: () => undefined,
  };
  vi.stubGlobal("document", {
    createElement: () => textarea,
    body: {
      appendChild: () => {
        state.appended += 1;
      },
    },
    execCommand: (command: string) => {
      if (command === "copy" && execResult) state.copied.push(textarea.value);
      return execResult;
    },
  });
  return state;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("copyToClipboard", () => {
  it("uses the async clipboard when available", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    expect(await copyToClipboard("132089006")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("132089006");
  });

  it("falls back to execCommand when navigator.clipboard is missing", async () => {
    vi.stubGlobal("navigator", {});
    const state = stubDocument(true);
    expect(await copyToClipboard("132089006")).toBe(true);
    expect(state.copied).toEqual(["132089006"]);
  });

  it("falls back to execCommand when the async clipboard rejects", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
    const state = stubDocument(true);
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await copyToClipboard("12065")).toBe(true);
    expect(state.copied).toEqual(["12065"]);
    spy.mockRestore();
  });

  it("returns false when every strategy fails", async () => {
    vi.stubGlobal("navigator", {});
    stubDocument(false);
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await copyToClipboard("12065")).toBe(false);
    spy.mockRestore();
  });

  it("does not copy an empty value", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    expect(await copyToClipboard("")).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("never logs the copied value", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
    stubDocument(false);
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await copyToClipboard("SECRET-4455");
    const logged = JSON.stringify(spy.mock.calls.map((call) => call.map((item) => (item instanceof Error ? item.message : item))));
    spy.mockRestore();
    expect(logged).not.toContain("SECRET-4455");
  });
});
