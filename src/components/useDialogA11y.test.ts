import { describe, expect, it } from "vitest";
import { resolveTabTarget } from "./useDialogA11y";

describe("resolveTabTarget", () => {
  it("returns null when there are no focusable items", () => {
    expect(resolveTabTarget([], null, false)).toBeNull();
    expect(resolveTabTarget([], null, true)).toBeNull();
  });

  it("wraps from last to first on Tab", () => {
    expect(resolveTabTarget(["a", "b", "c"], "c", false)).toBe("a");
  });

  it("wraps from first to last on Shift+Tab", () => {
    expect(resolveTabTarget(["a", "b", "c"], "a", true)).toBe("c");
  });

  it("lets native Tab move when focus is inside the middle or moving inward", () => {
    expect(resolveTabTarget(["a", "b", "c"], "a", false)).toBeNull();
    expect(resolveTabTarget(["a", "b", "c"], "b", false)).toBeNull();
    expect(resolveTabTarget(["a", "b", "c"], "b", true)).toBeNull();
    expect(resolveTabTarget(["a", "b", "c"], "c", true)).toBeNull();
  });

  it("pulls focus back into the dialog when active element is outside", () => {
    expect(resolveTabTarget(["a", "b", "c"], null, false)).toBe("a");
    expect(resolveTabTarget(["a", "b", "c"], null, true)).toBe("c");
    expect(resolveTabTarget(["a", "b", "c"], "outside", false)).toBe("a");
    expect(resolveTabTarget(["a", "b", "c"], "outside", true)).toBe("c");
  });

  it("keeps focus on the sole focusable element on both Tab and Shift+Tab", () => {
    expect(resolveTabTarget(["only"], "only", false)).toBe("only");
    expect(resolveTabTarget(["only"], "only", true)).toBe("only");
  });
});
