import { describe, expect, it } from "vitest";
import { readBodyCapped } from "./http";

function streamed(parts: Uint8Array[]): Request {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
  return new Request("http://localhost/x", { method: "PUT", body: stream, duplex: "half" } as RequestInit);
}

describe("readBodyCapped", () => {
  it("returns the bytes of a body within the limit", async () => {
    const body = await readBodyCapped(streamed([Buffer.from("hola "), Buffer.from("mundo")]), 100);
    expect(body.toString()).toBe("hola mundo");
  });

  it("accepts a body of exactly the limit", async () => {
    expect((await readBodyCapped(streamed([Buffer.alloc(10, 1)]), 10)).length).toBe(10);
  });

  it("refuses one byte over the limit with a 413 even without a content length", async () => {
    await expect(readBodyCapped(streamed([Buffer.alloc(6), Buffer.alloc(5)]), 10)).rejects.toMatchObject({ status: 413 });
  });

  it("returns an empty buffer when there is no body", async () => {
    expect((await readBodyCapped(new Request("http://localhost/x", { method: "PUT" }), 10)).length).toBe(0);
  });

  it("does not trust a lying content length header", async () => {
    const request = new Request("http://localhost/x", { method: "PUT", body: Buffer.alloc(50), headers: { "content-length": "5" } });
    await expect(readBodyCapped(request, 10)).rejects.toMatchObject({ status: 413 });
  });
});
