import { embedMark, type ImageMark, readMark } from "./watermark.js";

type Canvas = [OffscreenCanvas, OffscreenCanvasRenderingContext2D];

function canvasOf(width: number, height: number): Canvas {
  const canvas = new OffscreenCanvas(width, height);
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) throw new Error("This browser can't draw on a canvas");
  g.imageSmoothingQuality = "high";
  return [canvas, g];
}

async function openPicture(source: Blob | string): Promise<ImageBitmap> {
  let blob = source;
  if (typeof blob === "string") {
    const response = await fetch(blob);
    if (!response.ok) throw new Error("Couldn't load the picture. Try again.");
    blob = await response.blob();
  }
  return createImageBitmap(blob);
}

export async function measurePicture(source: Blob | string) {
  const { width, height } = await openPicture(source);
  return { width, height };
}

/** The picture as it goes on sale, with at most `limit` pixels on its longer side. */
export async function prepareForSale(photo: Blob, limit: number) {
  const picture = await createImageBitmap(photo);
  const scale = Math.min(1, limit / Math.max(picture.width, picture.height));
  const width = Math.round(picture.width * scale);
  const height = Math.round(picture.height * scale);
  const [master, g] = canvasOf(width, height);
  g.drawImage(picture, 0, 0, width, height);

  // Blurred by making it tiny first. Older versions of Safari ignore canvas filters.
  const [tiny, small] = canvasOf(28, Math.max(1, Math.round((28 * height) / width)));
  small.drawImage(master, 0, 0, tiny.width, tiny.height);
  const [blurred, large] = canvasOf(480, Math.max(1, Math.round((480 * height) / width)));
  large.drawImage(tiny, 0, 0, blurred.width, blurred.height);
  return {
    width,
    height,
    master: await master.convertToBlob({ type: "image/jpeg", quality: 0.95 }),
    preview: await blurred.convertToBlob({ type: "image/jpeg", quality: 0.8 }),
  };
}

/** This buyer's own copy. PNG, so that saving it doesn't wear the mark down. */
export async function signPicture(source: Blob | string, autographId: string): Promise<Blob> {
  const picture = await openPicture(source);
  const [canvas, g] = canvasOf(picture.width, picture.height);
  g.drawImage(picture, 0, 0);
  const pixels = g.getImageData(0, 0, canvas.width, canvas.height);
  embedMark(pixels, autographId);
  g.putImageData(pixels, 0, 0);
  return canvas.convertToBlob();
}

/** What happens to a picture on its way through a chat: edges cut off, saved as a small JPEG. */
export async function leakPicture(signed: Blob): Promise<Blob> {
  const picture = await createImageBitmap(signed);
  const left = Math.round(picture.width * 0.07) + 3;
  const top = Math.round(picture.height * 0.05) + 5;
  const [canvas, g] = canvasOf(Math.round(picture.width * 0.84), Math.round(picture.height * 0.86));
  g.drawImage(picture, -left, -top);
  return canvas.convertToBlob({ type: "image/jpeg", quality: 0.6 });
}

/**
 * Look for a buyer's ID. The mark has a fixed size in pixels, so a picture that was scaled is also
 * tried at the sizes it was sold in.
 */
export async function tracePicture(
  suspect: Blob,
  sizes: readonly { width: number; height: number }[],
): Promise<ImageMark> {
  const picture = await createImageBitmap(suspect);
  let best: ImageMark = { autographId: null, confidence: 0, blocks: 0 };
  for (const { width, height } of [picture, ...sizes]) {
    const isOriginal = width === picture.width && height === picture.height;
    const sameShape = Math.abs(width / height - picture.width / picture.height) < 0.01;
    if (best.blocks && (isOriginal || !sameShape)) continue;
    const [, g] = canvasOf(width, height);
    g.drawImage(picture, 0, 0, width, height);
    const mark = readMark(g.getImageData(0, 0, width, height));
    if (mark.autographId) return mark;
    if (!best.blocks) best = mark;
  }
  return best;
}
