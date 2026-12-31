import { createHash } from "node:crypto";
import type { MediaKind } from "@ink402/shared";
import { type UploadedContent, UploadRefused } from "./platform.js";

export function prepareText(kind: MediaKind, text: string): UploadedContent {
  if (!text) {
    throw new UploadRefused(
      kind === "photo" || kind === "video" || kind === "audio"
        ? "Choose a file to upload"
        : "Content body is required",
    );
  }
  // Never the whole text, however short it is.
  const teaserLength = Math.min(140, Math.floor(text.length / 3));
  return {
    mimeType: kind === "dataset" ? "application/json" : "text/markdown",
    autographTier: "metadata",
    previewPayload: { teaser: `${text.slice(0, teaserLength)}…` },
    fullContent: text,
    originalSha256: createHash("sha256").update(text).digest("hex"),
  };
}
