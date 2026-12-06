import { createHmac, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";

const __dirname = dirname(fileURLToPath(import.meta.url));
const AUTOGRAPH_CACHE_DIR = join(__dirname, "../../../../.data/autographs");
const STREAM_SECRET = process.env.INK402_ENTITLEMENT_SECRET ?? "ink402-testnet-demo-secret-v1";

/** Issue a compact HMAC-signed media token bound to (autographId, ext) for <img/video/audio src>. */
export function createMediaStreamToken(autographId: string, ext: "png" | "mp4" | "m4a"): string {
  const payload = `${autographId}.${ext}`;
  const sig = createHmac("sha256", STREAM_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifyMediaStreamToken(
  token: string,
  expectedAutographId: string,
): { ext: "png" | "mp4" | "m4a" } | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [id, ext, sig] = parts;
  if (!id || id !== expectedAutographId || !sig) return null;
  if (ext !== "png" && ext !== "mp4" && ext !== "m4a") return null;

  const expected = createHmac("sha256", STREAM_SECRET).update(`${id}.${ext}`).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return { ext };
}

function mimeForExt(ext: "png" | "mp4" | "m4a"): string {
  if (ext === "mp4") return "video/mp4";
  if (ext === "m4a") return "audio/mp4";
  return "image/png";
}

export function buildMediaUrl(autographId: string, ext: "png" | "mp4" | "m4a"): string {
  const token = createMediaStreamToken(autographId, ext);
  return `/api/media/${encodeURIComponent(autographId)}?token=${encodeURIComponent(token)}`;
}

export function getAutographedFileSize(autographId: string, ext: "png" | "mp4" | "m4a"): number {
  const filePath = join(AUTOGRAPH_CACHE_DIR, `${autographId}.${ext}`);
  if (!existsSync(filePath)) return 0;
  return statSync(filePath).size;
}

export function createMediaRouter() {
  const router = new Hono();

  /**
   * Binary HTTP Media Streaming endpoint with full HTTP Range (206 Partial Content)
   * and immutable ETag caching for unlocked video, audio, and photo assets.
   */
  router.get("/:autographId", (c) => {
    const autographId = c.req.param("autographId").replace(/[^a-f0-9]/gi, "");
    const token = c.req.query("token")?.trim() ?? "";
    const verified = verifyMediaStreamToken(token, autographId);
    if (!verified) {
      return c.json({ error: "Invalid or missing media stream token" }, 401);
    }

    const filePath = join(AUTOGRAPH_CACHE_DIR, `${autographId}.${verified.ext}`);
    if (!existsSync(filePath)) {
      return c.json({ error: "Autographed media not found" }, 404);
    }

    const mimeType = mimeForExt(verified.ext);
    const totalSize = statSync(filePath).size;
    const etag = `"ink402-media-${autographId}"`;

    if (c.req.header("if-none-match") === etag) {
      return c.body(null, 304);
    }

    const downloadName = c.req.query("download");
    const commonHeaders: Record<string, string> = {
      "Content-Type": mimeType,
      "Accept-Ranges": "bytes",
      ETag: etag,
      "Cache-Control": "private, max-age=31536000, immutable",
      ...(downloadName
        ? {
            "Content-Disposition": `attachment; filename="${downloadName.replace(/[^a-z0-9._-]/gi, "_")}"`,
          }
        : {}),
    };

    const rangeHeader = c.req.header("range");
    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (match) {
        const start = match[1] ? Number.parseInt(match[1], 10) : 0;
        const requestedEnd = match[2] ? Number.parseInt(match[2], 10) : totalSize - 1;
        if (Number.isNaN(start) || start >= totalSize) {
          return c.body(null, 416, { "Content-Range": `bytes */${totalSize}` });
        }
        const end = Math.min(requestedEnd, totalSize - 1);
        const fullBuf = readFileSync(filePath);
        const chunk = fullBuf.subarray(start, end + 1);
        return new Response(chunk, {
          status: 206,
          headers: {
            ...commonHeaders,
            "Content-Range": `bytes ${start}-${end}/${totalSize}`,
            "Content-Length": String(chunk.byteLength),
          },
        });
      }
    }

    const fullBuf = readFileSync(filePath);
    return new Response(fullBuf, {
      status: 200,
      headers: {
        ...commonHeaders,
        "Content-Length": String(fullBuf.byteLength),
      },
    });
  });

  return router;
}
