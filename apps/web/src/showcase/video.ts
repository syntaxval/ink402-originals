import { blockDifference } from "./watermark.js";

/** Written by `services/autograph/make_fragments.py`. */
export interface Manifest {
  width: number;
  height: number;
  seconds: number;
  header: number;
  a: number[];
  b: number[];
  lookAt: number[];
  levelA: number[];
  levelB: number[];
}

const SLICES = 64;
/** An unrelated video agrees with a given buyer this often once in several million tries. */
const ENOUGH_SLICES = 52;

let master: Promise<{ manifest: Manifest; a: Blob; b: Blob }> | undefined;

async function get(name: string): Promise<Response> {
  const response = await fetch(`/showcase/${name}`);
  if (!response.ok) throw new Error("Couldn't load the video. Try again.");
  return response;
}

function loadMaster() {
  master ??= Promise.all([
    get("promo.json").then((response) => response.json() as Promise<Manifest>),
    get("promo-a.bin").then((response) => response.blob()),
    get("promo-b.bin").then((response) => response.blob()),
  ]).then(([manifest, a, b]) => ({ manifest, a, b }));
  master.catch(() => {
    master = undefined;
  });
  return master;
}

export const bitsOf = (autographId: string): number[] =>
  [...autographId].flatMap((digit) => {
    const value = Number.parseInt(digit, 16);
    return [8, 4, 2, 1].map((bit) => (value & bit ? 1 : 0));
  });

/** Which bytes of the two versions make up this buyer's file. */
export function piecesFor(manifest: Manifest, autographId: string) {
  let atA = manifest.header;
  let atB = 0;
  const pieces = [{ version: 0, start: 0, end: manifest.header }];
  bitsOf(autographId).forEach((bit, i) => {
    const endA = atA + (manifest.a[i] ?? 0);
    const endB = atB + (manifest.b[i] ?? 0);
    pieces.push(
      bit ? { version: 1, start: atB, end: endB } : { version: 0, start: atA, end: endA },
    );
    atA = endA;
    atB = endB;
  });
  return pieces;
}

/** This buyer's own copy: slice 1 from version A or B, slice 2 from version A or B, and so on. */
export async function signVideo(autographId: string): Promise<Blob> {
  const { manifest, a, b } = await loadMaster();
  const parts = piecesFor(manifest, autographId).map(({ version, start, end }) =>
    (version ? b : a).slice(start, end),
  );
  return new Blob(parts, { type: "video/mp4" });
}

/** Which version of each slice was measured: "0" for A and "1" for B. */
export function slicesFrom(
  levels: readonly number[],
  { levelA, levelB }: Pick<Manifest, "levelA" | "levelB">,
): string {
  return levels
    .map((level, i) => (level > ((levelA[i] as number) + (levelB[i] as number)) / 2 ? "1" : "0"))
    .join("");
}

/** The copy whose order of slices fits best, if it fits well enough. The server has the same rule. */
export function closestCopy<Copy extends { autographId: string }>(
  slices: string,
  copies: readonly Copy[],
): { copy: Copy | null; confidence: number } {
  let best: { copy: Copy | null; agree: number } = { copy: null, agree: 0 };
  for (const copy of copies) {
    const agree = bitsOf(copy.autographId).filter((bit, i) => String(bit) === slices[i]).length;
    if (agree > best.agree) best = { copy, agree };
  }
  return {
    copy: best.agree >= ENOUGH_SLICES ? best.copy : null,
    confidence: best.agree / SLICES,
  };
}

function event(video: HTMLVideoElement, name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = new AbortController();
    const finish = (then: () => void) => () => {
      stop.abort();
      clearTimeout(timer);
      then();
    };
    const fail = finish(() => reject(new Error("This browser can't read that video.")));
    const timer = setTimeout(fail, 15_000);
    video.addEventListener(name, finish(resolve), { signal: stop.signal });
    video.addEventListener("error", fail, { signal: stop.signal });
  });
}

function averageDifference({ data, width, height }: ImageData): number {
  const luma = new Float32Array(width * height);
  for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
    luma[i] =
      (data[p] as number) * 0.299 +
      (data[p + 1] as number) * 0.587 +
      (data[p + 2] as number) * 0.114;
  }
  let sum = 0;
  let count = 0;
  for (let y = 0; y + 8 <= height; y += 8) {
    for (let x = 0; x + 8 <= width; x += 8, count++)
      sum += blockDifference(luma, y * width + x, width);
  }
  // The video encoder counts the two coefficients the other way round.
  return -sum / count;
}

/** Watch the film and note the version of every slice. Null if it is another film. */
export async function readSlices(suspect: Blob): Promise<string | null> {
  const { manifest } = await loadMaster();
  const { width, height, seconds, lookAt } = manifest;
  const video = document.createElement("video");
  const url = URL.createObjectURL(suspect);
  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    const ready = event(video, "loadeddata");
    video.src = url;
    await ready;
    if (Number.isFinite(video.duration) && Math.abs(video.duration - seconds) > 0.5) {
      return null;
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext("2d", { willReadFrequently: true });
    if (!g) throw new Error("This browser can't draw on a canvas");
    const levels: number[] = [];
    const frame = seconds / SLICES / 12;
    for (let slice = 0; slice < SLICES; slice++) {
      let sum = 0;
      for (const share of lookAt) {
        const seeked = event(video, "seeked");
        // The middle of the frame, so rounding can't land on the one before.
        video.currentTime = (slice * 12 + Math.floor(share * 12) + 0.5) * frame;
        await seeked;
        g.drawImage(video, 0, 0, width, height);
        sum += averageDifference(g.getImageData(0, 0, width, height));
      }
      levels.push(sum / lookAt.length);
    }
    return slicesFrom(levels, manifest);
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
