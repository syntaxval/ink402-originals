import { embedMark } from "../src/showcase/watermark.js";
import { type Ctx, clamp, lerp, newCanvas, pixels, rng, smooth } from "./drawing.js";
import { SHEET } from "./recipe.js";

/**
 * The promo video, drawn frame by frame. It lasts 64 slices of 0.4 seconds, because every slice
 * later carries one bit of the buyer's ID.
 */
export const WIDTH = 1280;
export const HEIGHT = 720;

const ALICE = { name: "Alice", id: "a11ce0b5e55ed402", color: "#fbbf24" };
const BOB = { name: "Bob", id: "b0b5ca4e1eaf0402", color: "#38bdf8" };
const SANS = "-apple-system, 'SF Pro Display', Inter, 'Helvetica Neue', sans-serif";
const MONO = "ui-monospace, 'SF Mono', Menlo, monospace";

interface Pictures {
  sheet: HTMLImageElement;
  cover: HTMLImageElement;
  /** What the watermark changed, made visible. */
  marks: [HTMLCanvasElement, HTMLCanvasElement];
  leak: HTMLImageElement;
  backdrop: HTMLCanvasElement;
}

const load = async (src: string) => {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
};

function signed(sheet: HTMLImageElement, id: string, color: string) {
  const [canvas, g] = newCanvas(SHEET.width, SHEET.height);
  g.drawImage(sheet, 0, 0);
  const before = g.getImageData(0, 0, canvas.width, canvas.height);
  const after = g.getImageData(0, 0, canvas.width, canvas.height);
  embedMark(after, id);
  g.putImageData(after, 0, 0);
  const rgb = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));
  const mark = pixels(canvas.width, canvas.height, (x, y) => {
    const p = (y * canvas.width + x) * 4;
    const change = ((after.data[p + 1] as number) - (before.data[p + 1] as number)) / 9;
    const amount = Math.abs(change);
    return [rgb[0] as number, rgb[1] as number, rgb[2] as number, 255 * clamp(amount)];
  });
  return { canvas, mark };
}

export async function loadPictures(): Promise<Pictures> {
  const [sheet, cover] = await Promise.all([
    load("/showcase/recipe-sheet.webp"),
    load("/showcase/recipe-cover.webp"),
  ]);
  const alice = signed(sheet, ALICE.id, ALICE.color);
  const bob = signed(sheet, BOB.id, BOB.color);
  // Bob's copy really is cropped and saved as a bad JPEG here.
  const [cut, g] = newCanvas(880, 620);
  g.drawImage(bob.canvas, -58, -83);
  const leak = await load(cut.toDataURL("image/jpeg", 0.4));
  const noise = rng(3);
  const [backdrop, b] = newCanvas(WIDTH, HEIGHT);
  b.fillStyle = "#050b1c";
  b.fillRect(0, 0, WIDTH, HEIGHT);
  const glow = b.createRadialGradient(WIDTH / 2, 250, 40, WIDTH / 2, 330, 860);
  glow.addColorStop(0, "rgb(38 54 96 / .75)");
  glow.addColorStop(1, "rgb(2 6 23 / 0)");
  b.fillStyle = glow;
  b.fillRect(0, 0, WIDTH, HEIGHT);
  // Grain hides the watermark in flat areas and stops banding.
  b.drawImage(
    pixels(WIDTH, HEIGHT, () => {
      const value = noise();
      const shade = value > 0.5 ? 255 : 0;
      return [shade, shade, shade, Math.abs(value - 0.5) * 22];
    }),
    0,
    0,
  );
  return { sheet, cover, marks: [alice.mark, bob.mark], leak, backdrop };
}

const out = (t: number) => 1 - (1 - clamp(t)) ** 3;
/** 0 before `from`, 1 after `from + length`. */
const ease = (t: number, from: number, length: number) => out((t - from) / length);
/** Visible from one second to the other, with soft ends. */
const during = (t: number, from: number, to: number) =>
  smooth(from, from + 0.35, t) * (1 - smooth(to - 0.3, to, t));

interface TextOptions {
  size: number;
  color?: string;
  alpha?: number;
  font?: string;
  weight?: number;
  align?: CanvasTextAlign;
  spacing?: string;
}

function text(g: Ctx, value: string, x: number, y: number, options: TextOptions) {
  const { size, color = "#f8fafc", alpha = 1, font = SANS, weight = 700 } = options;
  if (alpha <= 0) return;
  g.save();
  g.globalAlpha *= alpha;
  g.fillStyle = color;
  g.font = `${weight} ${size}px ${font}`;
  g.letterSpacing = options.spacing ?? (font === SANS ? `${-size * 0.022}px` : "0px");
  g.textAlign = options.align ?? "center";
  g.fillText(value, x, y);
  g.restore();
}

/** A line of the story. It rises a little as it appears. */
function headline(g: Ctx, t: number, from: number, to: number, value: string, y = 652) {
  const alpha = during(t, from, to);
  text(g, value, WIDTH / 2, y + 16 * (1 - ease(t, from, 0.6)), { size: 46, alpha });
}

function shadow(g: Ctx, blur: number, draw: () => void) {
  g.save();
  g.shadowColor = "rgb(0 0 0 / .55)";
  g.shadowBlur = blur;
  g.shadowOffsetY = blur * 0.45;
  draw();
  g.restore();
}

/** The recipe around the origin. `open` goes from 0, folded, to 1, flat. */
function note(g: Ctx, { sheet, cover }: Pictures, width: number, open: number) {
  const scale = width / SHEET.width;
  const { height, top, bottom } = SHEET;
  const middle = height - top - bottom;
  g.save();
  g.scale(scale, scale);
  const foot = height - bottom;
  const upper = Math.cos(Math.PI * (1 - clamp(open * 2)));
  const lower = Math.cos(Math.PI * (1 - clamp(open * 2 - 1)));
  // What can be seen of the paper stays in the middle.
  const from = top * (1 - Math.max(0, upper));
  const to = foot + bottom * Math.max(0, lower);
  g.translate(-SHEET.width / 2, -(from + to) / 2);
  const panel = (y: number, h: number) =>
    g.drawImage(sheet, 0, y, SHEET.width, h, 0, y, SHEET.width, h);
  const shade = (y: number, h: number, amount: number) => {
    g.fillStyle = `rgb(30 15 0 / ${amount})`;
    g.fillRect(0, y, SHEET.width, h);
  };
  shadow(g, 34, () => {
    g.fillStyle = "#eadfc4";
    g.fillRect(0, top, SHEET.width, middle);
  });
  panel(top, middle);
  // The lower part folds down in the second half.
  g.save();
  g.translate(0, foot);
  g.scale(1, lower);
  g.translate(0, -foot);
  if (lower > 0) panel(foot, bottom);
  else {
    g.fillStyle = "#efe4ca";
    g.fillRect(0, foot, SHEET.width, bottom);
  }
  shade(foot, bottom, 0.25 * (1 - Math.abs(lower)));
  g.restore();
  // The upper part, with the pattern on its back, opens first.
  g.save();
  g.translate(0, top);
  if (upper > 0) {
    g.scale(1, upper);
    g.translate(0, -top);
    panel(0, top);
    shade(0, top, 0.25 * (1 - upper));
  } else {
    g.scale(1, -upper);
    shadow(g, 12, () => g.drawImage(cover, 0, 0, SHEET.width, top));
    shade(0, top, 0.25 * (1 + upper));
  }
  g.restore();
  g.restore();
}

function pill(g: Ctx, x: number, y: number, name: string, color: string, alpha: number) {
  if (alpha <= 0) return;
  g.save();
  g.globalAlpha *= alpha;
  g.font = `600 24px ${SANS}`;
  const width = g.measureText(name).width + 62;
  g.fillStyle = "rgb(15 23 42 / .95)";
  g.strokeStyle = color;
  g.lineWidth = 2;
  g.beginPath();
  g.roundRect(x - width / 2, y - 23, width, 46, 23);
  g.fill();
  g.stroke();
  g.fillStyle = color;
  g.beginPath();
  g.arc(x - width / 2 + 24, y, 6, 0, 7);
  g.fill();
  text(g, name, x + 12, y + 8, { size: 24, weight: 600 });
  g.restore();
}

const bitsOf = (id: string) =>
  [...id].flatMap((digit) =>
    [...Number.parseInt(digit, 16).toString(2).padStart(4, "0")].map(Number),
  );

function drawCopies(g: Ctx, t: number, pictures: Pictures) {
  // 0 to 14.4 seconds: one note becomes two copies, and a light shows how they differ.
  const land = ease(t, 0, 0.9);
  const open = clamp((t - 3.5) / 1.9);
  const split = ease(t, 5.7, 1);
  const leave = smooth(14, 14.5, t);
  const both = [ALICE, BOB] as const;
  g.save();
  g.globalAlpha = smooth(0, 0.35, t) * (1 - leave);
  both.forEach((buyer, i) => {
    if (i === 1 && split <= 0) return;
    const side = i ? 1 : -1;
    g.save();
    const width = lerp(lerp(560, 402, smooth(0, 1, open)), 384, split);
    g.translate(WIDTH / 2 + side * 250 * split, lerp(lerp(560, 292, land), 296, open));
    g.rotate(lerp(-0.045, 0, open) + side * 0.012 * split);
    note(g, pictures, width, open);
    // The light moves down over both copies.
    const reveal = smooth(9.7, 11.6, t);
    if (reveal > 0) {
      const height = (width * SHEET.height) / SHEET.width;
      g.save();
      g.beginPath();
      g.rect(-width / 2, -height / 2, width, height * reveal);
      g.clip();
      g.fillStyle = "rgb(2 6 23 / .9)";
      g.fillRect(-width / 2, -height / 2, width, height);
      const mark = pictures.marks[i] as HTMLCanvasElement;
      g.drawImage(mark, -width / 2, -height / 2, width, height);
      g.restore();
      if (reveal < 1) {
        g.fillStyle = buyer.color;
        g.fillRect(-width / 2 - 14, -height / 2 + height * reveal - 1.5, width + 28, 3);
      }
    }
    g.restore();
    pill(g, WIDTH / 2 + side * 250, 40, buyer.name, buyer.color, ease(t, 6.3, 0.5));
  });
  g.restore();
  // A closer look at the same two squares of both copies.
  const zoom = ease(t, 12, 0.7) * (1 - leave);
  if (zoom > 0) {
    both.forEach((buyer, i) => {
      const x = WIDTH / 2 + (i ? 250 : -250);
      const size = 250 * zoom;
      g.save();
      g.globalAlpha = zoom;
      g.beginPath();
      g.arc(x, 300, size / 2, 0, 7);
      g.fillStyle = "#020617";
      g.fill();
      g.save();
      g.clip();
      // One square of eight by eight pixels carries one bit.
      const bits = bitsOf(buyer.id);
      for (let k = 0; k < 64; k++) {
        text(g, String(bits[k]), x - 112 + (k % 8) * 32, 199 + Math.floor(k / 8) * 32, {
          size: 24,
          font: MONO,
          weight: 600,
          color: bits[k] ? buyer.color : "#475569",
        });
      }
      g.restore();
      g.strokeStyle = buyer.color;
      g.lineWidth = 4;
      g.stroke();
      g.restore();
    });
  }
}

function drawLeak(g: Ctx, t: number, { leak }: Pictures) {
  const appear = ease(t, 14.4, 0.7);
  const alpha = smooth(14.4, 14.7, t) * (1 - smooth(20.5, 20.9, t));
  if (alpha <= 0) return;
  g.save();
  g.globalAlpha = alpha;
  const aside = smooth(17.4, 18.1, t);
  g.translate(lerp(WIDTH / 2, 372, aside), lerp(390, 312, appear));
  g.scale(lerp(1, 0.94, aside), lerp(1, 0.94, aside));
  shadow(g, 40, () => {
    g.fillStyle = "#0f172a";
    g.beginPath();
    g.roundRect(-300, -256, 600, 512, 24);
    g.fill();
  });
  g.strokeStyle = "#334155";
  g.lineWidth = 1.5;
  g.stroke();
  g.fillStyle = "#475569";
  g.beginPath();
  g.arc(-256, -216, 18, 0, 7);
  g.fill();
  text(g, "anon_baker", -224, -218, { size: 19, weight: 600, align: "left" });
  text(g, "free recipe, dont pay for this lol", -224, -194, {
    size: 17,
    weight: 400,
    color: "#94a3b8",
    align: "left",
  });
  g.save();
  g.beginPath();
  g.roundRect(-276, -170, 552, 389, 14);
  g.clip();
  g.drawImage(leak, -276, -170, 552, 389);
  const scan = clamp((t - 17.7) / 1.5);
  if (scan > 0 && scan < 1) {
    const x = -276 + 552 * scan;
    const light = g.createLinearGradient(x - 130, 0, x, 0);
    light.addColorStop(0, "rgb(56 189 248 / 0)");
    light.addColorStop(1, "rgb(56 189 248 / .5)");
    g.fillStyle = light;
    g.fillRect(x - 130, -170, 130, 389);
    g.fillStyle = "#e0f2fe";
    g.fillRect(x - 2, -170, 4, 389);
  }
  g.restore();
  g.restore();

  // The bits come out of the picture as the light passes.
  if (aside <= 0) return;
  g.save();
  g.globalAlpha = alpha * aside;
  const left = 744;
  const top = 116;
  const bits = bitsOf(BOB.id);
  bits.forEach((bit, i) => {
    const x = left + (i % 16) * 27;
    const y = top + Math.floor(i / 16) * 34;
    const known = smooth(i / 64, i / 64 + 0.06, scan);
    text(g, known > 0 ? String(bit) : "·", x, y, {
      size: 23,
      font: MONO,
      weight: 600,
      color: known > 0 ? (bit ? "#7dd3fc" : "#64748b") : "#334155",
      align: "left",
    });
  });
  const found = ease(t, 19.2, 0.5);
  text(g, BOB.id, left, 306, {
    size: 41,
    font: MONO,
    weight: 600,
    color: "#7dd3fc",
    alpha: found,
    align: "left",
  });
  text(g, "It was Bob.", left - 4, 424 + 20 * (1 - ease(t, 19.4, 0.5)), {
    size: 78,
    alpha: ease(t, 19.4, 0.5),
    align: "left",
  });
  g.restore();
}

/** The logo from `Ink402Logo.tsx`. */
const LOGO = [
  "M 74 92 C 62 93 54 85 55 74 C 56 66 61 61 67 59 C 70 57 71 52 75 51 C 79 50 82 54 83 58 C 85 61 89 61 93 59 C 97 57 100 61 98 66 C 95 72 91 74 91 80 C 91 87 84 92 74 92 Z",
  "M 46 54 a 6 6 0 1 0 12 0 a 6 6 0 1 0 -12 0 Z",
  "M 60.2 41 a 3.8 3.8 0 1 0 7.6 0 a 3.8 3.8 0 1 0 -7.6 0 Z",
  "M 64 114 Q 64 107 71 106.5 Q 80 105.5 88 102 L 88 149 L 131 82 Q 134 77 140 77 L 152 77 Q 157 77 154.5 82 L 113 151 L 130 151 Q 132 151 132 153 L 132 172 Q 132 174 130 174 L 88 174 L 88 192 Q 88 198 82 198 L 70 198 Q 64 198 64 192 Z",
  "M 163 87 L 163 151 L 171 151 Q 176 151 176 156 L 176 169 Q 176 174 171 174 L 163 174 L 163 192 Q 163 198 157 198 L 145 198 Q 139 198 139 192 L 139 127 Z",
].map((path) => new Path2D(path));

function drawEnd(g: Ctx, t: number) {
  const alpha = smooth(20.8, 21.2, t);
  if (alpha <= 0) return;
  const settle = smooth(23, 23.6, t);
  g.save();
  g.globalAlpha = alpha * (1 - settle);
  text(g, "This video is signed too.", WIDTH / 2, 300, { size: 62 });
  text(g, "64 slices. Two versions of each. The order names the buyer.", WIDTH / 2, 356, {
    size: 25,
    weight: 400,
    color: "#94a3b8",
  });
  const random = rng(9);
  for (let i = 0; i < 64; i++) {
    const shown = ease(t, 21.3 + i * 0.016, 0.3);
    const isB = random() > 0.5;
    g.fillStyle = isB ? BOB.color : ALICE.color;
    g.globalAlpha = alpha * (1 - settle) * shown;
    g.beginPath();
    g.roundRect(192 + i * 14, 416 + (isB ? 25 : 0), 10, 34 * shown, 3);
    g.fill();
  }
  g.restore();
  if (settle <= 0) return;
  g.save();
  g.globalAlpha = settle;
  g.save();
  g.translate(WIDTH / 2, 236 + 14 * (1 - ease(t, 23.1, 0.7)));
  g.scale(1.16 * 1.25, 1.25);
  g.translate(-112, -117.6);
  const gold = g.createLinearGradient(0, 36, 0, 198);
  gold.addColorStop(0, "#fde047");
  gold.addColorStop(0.4, "#fbbf24");
  gold.addColorStop(1, "#f59e0b");
  g.fillStyle = gold;
  for (const path of LOGO) g.fill(path);
  g.restore();
  text(g, "Sell the original. Know every copy.", WIDTH / 2, 446, { size: 54 });
  text(g, "ink402", WIDTH / 2, 506, { size: 32, weight: 500, color: "#fbbf24", spacing: "1px" });
  g.restore();
}

export function drawFrame(g: Ctx, t: number, pictures: Pictures) {
  g.drawImage(pictures.backdrop, 0, 0);
  drawCopies(g, t, pictures);
  drawLeak(g, t, pictures);
  drawEnd(g, t);
  headline(g, t, 0.7, 3.3, "Marta sells her secret recipe.");
  headline(g, t, 6, 7.9, "Two people buy it.");
  headline(g, t, 8, 9.6, "The copies look the same.");
  headline(g, t, 10.2, 14.2, "They are not.");
  headline(g, t, 14.9, 17.4, "Then one turns up online. Cropped and compressed.");
}
