import { afterEach, describe, expect, it, vi } from "vitest";
import { ServiceError } from "../serviceError";
import { OPERATION_IDLE_MS } from "./backupConfig";
import { acquireOperation, currentOperation, describeOperation, findOperation, releaseOperation, resetOperations, touchOperation } from "./operation";

afterEach(async () => {
  await resetOperations();
});

function acquire(kind: "export" | "import" = "export", owner = "u1", now = 1000, cleanup = async () => undefined) {
  return acquireOperation({ kind, ownerId: owner, now, ttlMs: OPERATION_IDLE_MS, cleanup });
}

async function busy(run: () => unknown): Promise<ServiceError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ServiceError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
}

describe("operation lock", () => {
  it("allows one operation at a time and says which one is running", async () => {
    const first = await acquire("export", "u1", 1000);
    expect(first.id).toMatch(/^[0-9a-f]{32}$/);
    const error = await busy(() => acquire("import", "u2", 1000 + 5 * 60_000));
    expect(error.status).toBe(409);
    expect(error.message).toContain("Hay otra operación de respaldo en curso");
    expect(error.message).toContain("exportación");
    expect(error.message).toContain("5 min");
  });

  it("frees the lock when the operation is released", async () => {
    const first = await acquire();
    await releaseOperation(first.id);
    expect(currentOperation()).toBeNull();
    expect((await acquire()).id).not.toBe(first.id);
  });

  it("runs the cleanup once when released", async () => {
    const cleanup = vi.fn(async () => undefined);
    const op = await acquire("import", "u1", 1000, cleanup);
    await releaseOperation(op.id);
    await releaseOperation(op.id);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it("only lets the owner find the operation", async () => {
    const op = await acquire("export", "u1");
    expect(findOperation(op.id, "u1", 1000)?.id).toBe(op.id);
    expect(findOperation(op.id, "u2", 1000)).toBeNull();
    expect(findOperation("0".repeat(32), "u1", 1000)).toBeNull();
    expect(findOperation("not-an-id", "u1", 1000)).toBeNull();
  });

  it("expires an idle operation, runs its cleanup and frees the lock", async () => {
    const cleanup = vi.fn(async () => undefined);
    const op = await acquire("import", "u1", 1000, cleanup);
    expect(findOperation(op.id, "u1", 1000 + OPERATION_IDLE_MS - 1)?.state).toBe("preparing");
    const gone = findOperation(op.id, "u1", 1000 + OPERATION_IDLE_MS + 1);
    expect(gone?.state).toBe("expired");
    await vi.waitFor(() => expect(cleanup).toHaveBeenCalledTimes(1));
    expect(currentOperation()).toBeNull();
  });

  it("lets a new operation start after the previous one expired", async () => {
    await acquire("export", "u1", 1000);
    const next = await acquire("import", "u2", 1000 + OPERATION_IDLE_MS + 5);
    expect(next.kind).toBe("import");
  });

  it("keeps a finished operation readable by its owner with its final state", async () => {
    const op = await acquire("export", "u1");
    await releaseOperation(op.id, "failed");
    expect(findOperation(op.id, "u1", 1000)?.state).toBe("failed");
    expect(findOperation(op.id, "u2", 1000)).toBeNull();
    expect(currentOperation()).toBeNull();
  });

  it("describes an operation without its cleanup or owner", async () => {
    const op = await acquire("export", "u1");
    op.result = { size: 5 };
    const described = describeOperation(op);
    expect(described).toMatchObject({ id: op.id, kind: "export", state: "preparing", size: 5 });
    expect(JSON.stringify(described)).not.toContain("u1");
    expect("cleanup" in described).toBe(false);
  });

  it("keeps one timer per operation however many times it is touched", async () => {
    vi.useFakeTimers();
    try {
      const op = await acquire("import", "u1", 1000);
      for (let i = 0; i < 2000; i += 1) touchOperation(op, 1000 + i, OPERATION_IDLE_MS);
      expect(vi.getTimerCount()).toBe(1);
      await releaseOperation(op.id);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps an operation alive while it is touched", async () => {
    const op = await acquire("import", "u1", 1000);
    touchOperation(op, 1000 + OPERATION_IDLE_MS - 10, OPERATION_IDLE_MS);
    expect(findOperation(op.id, "u1", 1000 + OPERATION_IDLE_MS + 500)?.id).toBe(op.id);
  });
});
