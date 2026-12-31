/**
 * The image watermark, for the browser. `services/autograph/watermark.py` explains how it works and
 * is the same algorithm. Change both together.
 */

const TILE_W = 10;
const TILE_H = 8;
const TOTAL_BITS = TILE_W * TILE_H;
const STRENGTH = 26;
const VOTE_CLIP = 20;
const MIN_CONFIDENCE = 0.6;
const SEARCH_SIZE = 2048;
const MIN_SIDE = 88;

export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface ImageMark {
  autographId: string | null;
  confidence: number;
  blocks: number;
}

const wave = (frequency: number, at: number) =>
  0.5 * Math.cos(((2 * at + 1) * frequency * Math.PI) / 16);

/** The dot product of a block with this is DCT coefficient (2, 3) minus coefficient (3, 2). */
export const PATTERN = Float32Array.from({ length: 64 }, (_, i) => {
  const y = i >> 3;
  const x = i & 7;
  return wave(2, y) * wave(3, x) - wave(3, y) * wave(2, x);
});

function crc16(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return ~crc & 0xffff;
}

function toBits(autographId: string): number[] {
  if (!/^[0-9a-f]{16}$/.test(autographId)) throw new Error("An autograph ID has 16 hex digits");
  const id = Uint8Array.from({ length: 8 }, (_, i) =>
    Number.parseInt(autographId.slice(i * 2, i * 2 + 2), 16),
  );
  const crc = crc16(id);
  return [...id, crc >> 8, crc & 255].flatMap((byte) =>
    Array.from({ length: 8 }, (_, i) => (byte >> (7 - i)) & 1),
  );
}

/** The ID in these bits, or null if the checksum is wrong. */
function toId(bits: Uint8Array): string | null {
  const bytes = new Uint8Array(TOTAL_BITS / 8);
  bits.forEach((bit, i) => {
    bytes[i >> 3] = ((bytes[i >> 3] as number) << 1) | bit;
  });
  const id = bytes.subarray(0, 8);
  if (crc16(id) !== (((bytes[8] as number) << 8) | (bytes[9] as number))) return null;
  return Array.from(id, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function lumaOf({ data, width, height }: Pixels): Float32Array {
  const luma = new Float32Array(width * height);
  for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
    luma[i] =
      (data[p] as number) * 0.299 +
      (data[p + 1] as number) * 0.587 +
      (data[p + 2] as number) * 0.114;
  }
  return luma;
}

/** How strongly the block that starts here says 1 (positive) or 0 (negative). */
export function blockDifference(luma: Float32Array, start: number, width: number): number {
  let sum = 0;
  for (let y = 0, i = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++, i++) {
      sum += (luma[start + y * width + x] as number) * (PATTERN[i] as number);
    }
  }
  return sum;
}

/** Write the ID into the picture. The pixels are changed in place. */
export function embedMark(picture: Pixels, autographId: string): void {
  const { data, width, height } = picture;
  if (Math.min(width, height) < MIN_SIDE) throw new Error("This picture is too small to sign");
  const bits = toBits(autographId);
  const luma = lumaOf(picture);
  for (let by = 0; by + 8 <= height; by += 8) {
    for (let bx = 0; bx + 8 <= width; bx += 8) {
      const slot = ((by >> 3) % TILE_H) * TILE_W + ((bx >> 3) % TILE_W);
      const sign = bits[slot] ? 1 : -1;
      const difference = blockDifference(luma, by * width + bx, width);
      const push = Math.max(0, STRENGTH - sign * difference) * 0.5 * sign;
      if (!push) continue;
      for (let i = 0; i < 64; i++) {
        const p = ((by + (i >> 3)) * width + bx + (i & 7)) * 4;
        const change = push * (PATTERN[i] as number);
        // The array rounds and clamps.
        data[p] = (data[p] as number) + change;
        data[p + 1] = (data[p + 1] as number) + change;
        data[p + 2] = (data[p + 2] as number) + change;
      }
    }
  }
}

/** Look for an ID in a picture that may have been cropped or compressed. */
export function readMark(picture: Pixels): ImageMark {
  const { width, height } = picture;
  const luma = lumaOf(picture);
  const top = Math.max(0, (height - SEARCH_SIZE) >> 1);
  const left = Math.max(0, (width - SEARCH_SIZE) >> 1);
  const bottom = Math.min(height, top + SEARCH_SIZE);
  const right = Math.min(width, left + SEARCH_SIZE);
  const best: ImageMark = {
    autographId: null,
    confidence: 0,
    blocks: ((bottom - top) >> 3) * ((right - left) >> 3),
  };
  if (Math.min(width, height) < MIN_SIDE) return best;

  const sums = new Float32Array(TOTAL_BITS);
  const sizes = new Float32Array(TOTAL_BITS);
  const bits = new Uint8Array(TOTAL_BITS);
  for (let shift = 0; shift < 64; shift++) {
    sums.fill(0);
    sizes.fill(0);
    for (let y = top + (shift >> 3), row = 0; y + 8 <= bottom; y += 8, row++) {
      for (let x = left + (shift & 7), column = 0; x + 8 <= right; x += 8, column++) {
        const slot = (row % TILE_H) * TILE_W + (column % TILE_W);
        const difference = blockDifference(luma, y * width + x, width);
        const vote = Math.max(-VOTE_CLIP, Math.min(VOTE_CLIP, difference));
        sums[slot] = (sums[slot] as number) + vote;
        sizes[slot] = (sizes[slot] as number) + Math.abs(vote);
      }
    }
    let confidence = 0;
    for (let i = 0; i < TOTAL_BITS; i++) {
      confidence += Math.abs(sums[i] as number) / Math.max(sizes[i] as number, 1e-6) / TOTAL_BITS;
    }
    if (confidence <= Math.max(best.confidence, MIN_CONFIDENCE)) continue;
    for (let start = 0; start < TOTAL_BITS; start++) {
      const firstRow = Math.floor(start / TILE_W);
      for (let i = 0; i < TOTAL_BITS; i++) {
        const row = (Math.floor(i / TILE_W) + firstRow) % TILE_H;
        const column = ((i % TILE_W) + (start % TILE_W)) % TILE_W;
        bits[i] = (sums[row * TILE_W + column] as number) > 0 ? 1 : 0;
      }
      const autographId = toId(bits);
      if (autographId) Object.assign(best, { autographId, confidence });
    }
  }
  return best;
}
