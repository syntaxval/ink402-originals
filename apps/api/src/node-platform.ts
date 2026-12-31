import { createHash } from "node:crypto";
import { generateImagePreviewWithSidecar, ingestVideoAbWithSidecar } from "./autograph-client.js";
import { DEMO_CATALOG } from "./catalog.js";
import { type Platform, UploadRefused } from "./platform.js";
import { buildMediaUrl, createMediaRouter, getAutographedFileSize } from "./routes/media.js";
import { createVerifyRouter } from "./routes/verify.js";
import { stampContentWithAutographAsync } from "./stamping.js";
import { prepareText } from "./text-upload.js";

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const toDataUri = (mimeType: string, bytes: Uint8Array) =>
  `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`;

const EXTENSIONS: Partial<Record<string, "mp4" | "m4a" | "png">> = {
  video: "mp4",
  audio: "m4a",
  photo: "png",
};

/** The full app: files on disk, ffmpeg, and the watermark service in `services/autograph`. */
export const nodePlatform: Omit<Platform, "persistence"> = {
  isPublic: false,
  creatorSlugs: DEMO_CATALOG.map(({ slug }) => slug),
  stamp: stampContentWithAutographAsync,

  mediaUrl({ kind }, autographId) {
    const extension = EXTENSIONS[kind];
    return extension && getAutographedFileSize(autographId, extension) > 0
      ? buildMediaUrl(autographId, extension)
      : undefined;
  },

  async prepareUpload({ kind, file, text, slug, priceUsdc }) {
    if (!file || (kind !== "video" && kind !== "audio" && kind !== "photo")) {
      return prepareText(kind, text);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength === 0) throw new UploadRefused("The uploaded file is empty");

    if (kind === "video") {
      const { previewDataUri, width, height, durationSec, originalSha256 } =
        await ingestVideoAbWithSidecar(bytes, file.name, slug, priceUsdc);
      return {
        mimeType: "video/mp4",
        autographTier: "perceptual",
        previewPayload: {
          previewDataUri,
          resolution: `${width}×${height} • ${durationSec}s (64-bit A/B Pre-Segmented)`,
          license: "Creator Studio 64-Bit A/B Forensic Video",
        },
        fullContent: "",
        originalSha256,
      };
    }
    if (kind === "audio") {
      return {
        mimeType: "audio/mp4",
        autographTier: "perceptual",
        previewPayload: {
          teaser: `Audio Master (${(bytes.byteLength / 1024).toFixed(0)} KB) • 64-bit FFT Perceptual Autograph (.m4a AAC) embedded on unlock.`,
        },
        fullContent: toDataUri("audio/mp4", bytes),
        binaryMaster: bytes,
        originalSha256: sha256(bytes),
      };
    }
    const preview = await generateImagePreviewWithSidecar(bytes, file.name, priceUsdc);
    const mimeType = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
    return {
      mimeType,
      autographTier: "perceptual",
      previewPayload: {
        previewDataUri: preview.previewDataUri,
        resolution: `${preview.width}×${preview.height} Master`,
        license: "Creator Studio Single-Buyer License",
      },
      fullContent: toDataUri(mimeType, bytes),
      binaryMaster: bytes,
      originalSha256: sha256(bytes),
    };
  },

  addRoutes(app, deps) {
    app.route("/api/media", createMediaRouter());
    app.route("/api", createVerifyRouter(deps));
  },

  later: (work) => void work,
};
