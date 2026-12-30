/** Paper and ink from https://github.com/syntaxval/ink402-secrets, where notes are drawn like this. */
import { clamp, layered, lerp, newCanvas, noise2, pixels, rng, smooth } from "./drawing.js";

const TURN = 2 * Math.PI;
const TILE = 512;

interface PaperTiles {
  /** Fine colour speckle. */
  speck: HTMLCanvasElement;
  /** Fibres, as a height map. */
  fibre: HTMLCanvasElement;
}
let paperTiles: PaperTiles | undefined;

/** The texture of paper. Every note uses the same two tiles. */
export function getPaperTiles(): PaperTiles {
  paperTiles ??= makePaperTiles();
  return paperTiles;
}

function makePaperTiles(): PaperTiles {
  const random = rng(5);
  const speck = pixels(TILE, TILE, () => {
    const value = random();
    const shade = value > 0.5 ? 255 : 0;
    return [shade, shade, shade, Math.abs(value - 0.5) * 34];
  });
  const [fibre, g] = newCanvas(TILE, TILE);
  g.fillStyle = "rgb(128 128 128)";
  g.fillRect(0, 0, TILE, TILE);
  for (let i = 0; i < 9000; i++) {
    const x = random() * TILE;
    const y = random() * TILE;
    const angle = random() * TURN;
    const length = 5 + random() * 16;
    const bend = angle + (random() - 0.5) * 1.4;
    g.strokeStyle = random() > 0.5 ? "rgb(255 255 255 / .12)" : "rgb(0 0 0 / .12)";
    g.lineWidth = 0.7 + random() * 1.5;
    // Draw it again across the edges, so that the tile repeats without a seam.
    for (const left of [x - TILE, x, x + TILE]) {
      for (const top of [y - TILE, y, y + TILE]) {
        if (Math.min(left, top) < -30 || Math.max(left, top) > TILE + 30) continue;
        g.beginPath();
        g.moveTo(left, top);
        g.quadraticCurveTo(
          left + Math.cos(angle) * length,
          top + Math.sin(angle) * length,
          left + Math.cos(bend) * length * 2,
          top + Math.sin(bend) * length * 2,
        );
        g.stroke();
      }
    }
  }
  return { speck, fibre };
}

interface Drop {
  /** Distance from the centre, from 0 to 0.5. */
  x: number;
  y: number;
  size: number;
  strength: number;
}

function inkDrops(seed: number): Drop[] {
  const random = rng(seed * 7919 + 13);
  const drops: Drop[] = [];
  const add = (x: number, y: number, size: number, strength: number) =>
    drops.push({ x: Math.abs(x), y: Math.abs(y), size, strength });
  const hasHole = random() > 0.45;
  const core = 0.035 + random() * 0.035;
  if (!hasHole) add(0, 0, core, 1);
  const arms = 3 + ((random() * 3) | 0);
  const offset = random() > 0.5 ? 0 : 0.5;
  for (let i = 0; i < arms; i++) {
    const spread = ((i + offset) / (arms - 1 + offset * 2)) * (Math.PI / 2);
    let angle = clamp(spread + (random() - 0.5) * 0.24, 0, Math.PI / 2);
    const start = hasHole ? 0.07 + random() * 0.03 : 0.02;
    let x = Math.cos(angle) * start;
    let y = Math.sin(angle) * start;
    const length = 0.12 + random() * 0.2;
    const turn = (random() - 0.5) * 0.22;
    const width = 0.02 + random() * 0.021;
    const bulge = 0.3 + random() * 0.5;
    for (let step = 0; step <= 14; step++) {
      const along = step / 14;
      const thickness = 0.5 + 0.75 * Math.exp(-(((along - bulge) / 0.24) ** 2));
      add(x, y, width * thickness * (0.92 + random() * 0.16), 0.55);
      angle += turn * along;
      x += (Math.cos(angle) * length) / 14;
      y += (Math.sin(angle) * length) / 14;
    }
    add(x, y, width * (0.45 + random() * 0.4), 0.8);
    for (let k = 0, flown = 0.022; k < 3; k++) {
      flown += 0.018 + random() * 0.024;
      const size = (0.0095 - k * 0.0024) * (0.7 + random() * 0.5);
      add(x + Math.cos(angle) * flown, y + Math.sin(angle) * flown, size, 1.1);
    }
  }
  for (let i = 0; i < 6; i++) {
    const angle = (random() * Math.PI) / 2;
    const flown = 0.17 + random() * 0.24;
    const size = 0.003 + random() ** 3 * 0.008;
    add(Math.cos(angle) * flown, Math.sin(angle) * flown, size, 1.1);
  }
  return drops;
}

/** Where a drop of ink ends. */
export const INK_EDGE = 0.485;

/** Small enough that no mark is cut off at the edge of its picture. */
export const INK_FIT = 0.84;

/**
 * A person's ink mark, white on transparent. The paper was folded twice, so it mirrors both ways.
 * Marks that mirror only once look like insects and people.
 */
export function inkMark(seed: number, size = 640, fit = 1): HTMLCanvasElement {
  const noise = noise2(seed + 99);
  const amounts = inkAmounts(seed, size, fit);
  return pixels(size, size, (px, py) => {
    const amount = amounts[py * size + px] as number;
    const edge = smooth(INK_EDGE, INK_EDGE + 0.04, amount);
    if (!edge) return null;
    // Ink dries darker at the edge.
    const pooled = 0.15 * (1 - smooth(0.52, 0.74, amount));
    const wash = 0.12 * layered(noise, (px / size) * 7 + 20, (py / size) * 7, 3);
    return [255, 255, 255, 255 * edge * clamp(0.85 + pooled + wash, 0.6, 1)];
  });
}

/**
 * How much ink there is in each pixel. The paper stays clean below `INK_EDGE`. Some marks are wider
 * than the picture. A smaller `fit` leaves room for them.
 */
export function inkAmounts(seed: number, size: number, fit = 1): Float32Array {
  const unit = size * fit;
  const noise = noise2(seed + 99);
  const half = size / 2;
  // How much ink there is in one quarter.
  const ink = new Float32Array(half * half);
  for (const drop of inkDrops(seed)) {
    const reach = drop.size * 3.2 * unit;
    const sharpness = 1 / (2 * (drop.size * unit) ** 2);
    const add = (cx: number, cy: number) => {
      const right = Math.min(half, cx + reach);
      const bottom = Math.min(half, cy + reach);
      for (let y = Math.max(0, cy - reach) | 0; y < bottom; y++) {
        for (let x = Math.max(0, cx - reach) | 0; x < right; x++) {
          const distance = (x - cx) ** 2 + (y - cy) ** 2;
          const i = y * half + x;
          ink[i] = (ink[i] as number) + drop.strength * Math.exp(-distance * sharpness);
        }
      }
    };
    // Ink near a fold also comes through from the other side.
    for (const x of drop.x ? [drop.x, -drop.x] : [0]) {
      for (const y of drop.y ? [drop.y, -drop.y] : [0]) add(x * unit, y * unit);
    }
  }
  const inkAt = (x: number, y: number) => {
    const cx = clamp(Math.abs(x), 0, half - 1.01);
    const cy = clamp(Math.abs(y), 0, half - 1.01);
    const i = (cy | 0) * half + (cx | 0);
    const top = lerp(ink[i] as number, ink[i + 1] as number, cx % 1);
    const bottom = lerp(ink[i + half] as number, ink[i + half + 1] as number, cx % 1);
    return lerp(top, bottom, cy % 1);
  };
  return Float32Array.from({ length: size * size }, (_, i) => {
    const px = i % size;
    const py = Math.floor(i / size);
    const x = Math.abs(px - half + 0.5);
    const y = Math.abs(py - half + 0.5);
    const mx = (x / unit) * 9;
    const my = (y / unit) * 9;
    // Fine differences between the quarters, because no fold is perfect.
    const rx = (px / unit) * 42;
    const ry = (py / unit) * 42;
    return inkAt(
      x + (noise(mx, my) * 0.013 + noise(rx, ry) * 0.0022) * unit,
      y + (noise(mx + 50, my) * 0.013 + noise(rx, ry + 90) * 0.0022) * unit,
    );
  });
}

export function tint(mask: HTMLCanvasElement, color: string): HTMLCanvasElement {
  const [canvas, g] = newCanvas(mask.width, mask.height);
  g.drawImage(mask, 0, 0);
  g.globalCompositeOperation = "source-in";
  g.fillStyle = color;
  g.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}
