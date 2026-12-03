import type { Attachment } from "./types";

export function latestCardImage(attachments: Attachment[]): Attachment | undefined {
  return attachments.filter((a) => a.kind === "tarjeta" && a.mime.startsWith("image/")).at(-1);
}
