import { describe, expect, it } from "vitest";
import { latestCardImage } from "./cardImage";
import type { Attachment, AttachmentKind } from "./types";

function attachment(id: string, kind: AttachmentKind, mime: string): Attachment {
  return { id, kind, name: `${id}.bin`, description: "", mime, size: 1, storedName: `${id}.bin` };
}

describe("latestCardImage", () => {
  it("returns the last tarjeta image in array order", () => {
    const first = attachment("first", "tarjeta", "image/png");
    const second = attachment("second", "tarjeta", "image/jpeg");
    expect(latestCardImage([first, second])).toBe(second);
  });

  it("skips tarjeta entries whose mime is not an image", () => {
    const photo = attachment("photo", "tarjeta", "image/png");
    const document = attachment("document", "tarjeta", "application/pdf");
    expect(latestCardImage([photo, document])).toBe(photo);
  });

  it("skips images that are not tarjeta entries", () => {
    const annex = attachment("annex", "anexo", "image/png");
    const photo = attachment("photo", "tarjeta", "image/webp");
    expect(latestCardImage([annex, photo])).toBe(photo);
    expect(latestCardImage([annex])).toBeUndefined();
  });

  it("returns undefined for an empty list and for lists without a tarjeta image", () => {
    expect(latestCardImage([])).toBeUndefined();
    expect(latestCardImage([attachment("a", "contrato", "application/pdf"), attachment("b", "tarjeta", "text/plain")])).toBeUndefined();
  });

  it("accepts the bare image/ prefix and rejects near misses", () => {
    const bare = attachment("bare", "tarjeta", "image/");
    const near = attachment("near", "tarjeta", "images/png");
    expect(latestCardImage([near, bare])).toBe(bare);
    expect(latestCardImage([near])).toBeUndefined();
  });

  it("does not mutate the input array", () => {
    const input = [attachment("a", "tarjeta", "image/png"), attachment("b", "tarjeta", "image/png")];
    const snapshot = [...input];
    latestCardImage(input);
    expect(input).toEqual(snapshot);
  });
});
