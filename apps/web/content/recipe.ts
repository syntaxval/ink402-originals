import { getPaperTiles, inkMark, tint } from "./art.js";
import { type Ctx, layered, newCanvas, noise2, pixels, rng } from "./drawing.js";

/** Chef Marta's recipe on a sheet of paper, folded in three like a letter. */
export const SHEET = { width: 1000, height: 1400, top: 470, bottom: 410 };

const PAPER = "#f8efda";
const COCOA = "#4a2a1a";
const BANANA = "#eeb02c";
const MARK = 435;

const HAND = (size: number) => `${size}px "La Belle Aurore"`;

const INGREDIENTS = [
  "4 overripe bananas",
  "115 g butter",
  "150 g dark brown sugar",
  "2 eggs",
  "120 g sour cream",
  "240 g flour",
  "1 tsp baking soda",
  "salt, nutmeg, vanilla",
];

const STEPS = [
  "Roast the bananas in their peels,",
  "180 C for 12 min. Mash them.",
  "Brown the butter until it smells",
  "of hazelnuts. Let it cool.",
  "Stir in sugar, eggs, sour cream.",
  "Fold in the dry things. Stop early.",
  "Bake at 175 C for 35 min.",
];
/** The lines above that begin a new step. */
const STEP_STARTS = [0, 2, 4, 5, 6];

export function paper(g: Ctx, width: number, height: number, seed: number, color = PAPER) {
  const noise = noise2(seed);
  const { speck } = getPaperTiles();
  g.fillStyle = color;
  g.fillRect(0, 0, width, height);
  const clouds = pixels(96, 96, (x, y) => {
    const value = layered(noise, x / 14, y / 14);
    const shade = value > 0 ? 255 : 90;
    return [shade, shade * 0.9, shade * 0.7, Math.min(16, Math.abs(value) * 24)];
  });
  g.drawImage(clouds, 0, 0, width, height);
  const pattern = g.createPattern(speck, "repeat");
  if (pattern) {
    g.fillStyle = pattern;
    g.globalAlpha = 0.6;
    g.fillRect(0, 0, width, height);
    g.globalAlpha = 1;
  }
}

/** A banana about 100 units long, around the origin. */
function banana(g: Ctx, color: string, details: string | null) {
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(-46, -22);
  g.bezierCurveTo(-40, 22, 4, 40, 44, 14);
  g.bezierCurveTo(50, 10, 49, 3, 42, 4);
  g.bezierCurveTo(12, 10, -20, -2, -33, -30);
  g.bezierCurveTo(-35, -38, -37, -44, -42, -44);
  g.bezierCurveTo(-48, -44, -48, -36, -46, -22);
  g.fill();
  if (!details) return;
  g.strokeStyle = details;
  g.lineWidth = 2.4;
  g.lineCap = "round";
  g.stroke();
  g.beginPath();
  g.moveTo(-40, -24);
  g.bezierCurveTo(-30, 8, 4, 24, 36, 11);
  g.stroke();
  g.fillStyle = details;
  g.beginPath();
  g.ellipse(45, 9, 4, 5, 0.4, 0, 7);
  g.ellipse(-43, -43, 4, 3, 0, 0, 7);
  g.fill();
}

function stamp(g: Ctx, x: number, y: number, size: number) {
  g.drawImage(tint(inkMark(MARK), COCOA), x - size / 2, y - size / 2, size, size);
}

export function drawSheet(): HTMLCanvasElement {
  const { width, height } = SHEET;
  const [canvas, g] = newCanvas(width, height);
  const random = rng(11);
  paper(g, width, height, 7);

  // Butter got on it, of course.
  for (const [x, y, size] of [
    [842, 610, 74],
    [905, 690, 30],
    [150, 1290, 46],
  ] as const) {
    const grease = g.createRadialGradient(x, y, size * 0.2, x, y, size);
    grease.addColorStop(0, "rgb(196 146 60 / .17)");
    grease.addColorStop(0.86, "rgb(196 146 60 / .2)");
    grease.addColorStop(1, "rgb(196 146 60 / 0)");
    g.fillStyle = grease;
    g.fillRect(x - size, y - size, size * 2, size * 2);
  }

  const gap = 52;
  const first = 214;
  g.strokeStyle = "rgb(176 128 60 / .3)";
  g.lineWidth = 1.6;
  for (let y = first; y < height - 40; y += gap) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(width, y);
    g.stroke();
  }
  g.strokeStyle = "rgb(190 70 48 / .5)";
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(104, 0);
  g.lineTo(104, height);
  g.stroke();

  const write = (text: string, x: number, y: number, size: number, color = COCOA) => {
    g.fillStyle = color;
    g.font = HAND(size);
    let at = x;
    for (const word of text.split(" ")) {
      g.globalAlpha = 0.86 + random() * 0.14;
      g.fillText(word, at, y + (random() - 0.5) * 3);
      at += g.measureText(`${word} `).width;
    }
    g.globalAlpha = 1;
    return at;
  };

  write("Brown-butter banana cake", 136, 142, 76);
  g.save();
  g.translate(800, 330);
  g.rotate(-0.2);
  g.scale(2.1, 2.1);
  banana(g, BANANA, COCOA);
  g.restore();

  const line = (i: number) => first + gap * i - 8;
  INGREDIENTS.forEach((text, i) => {
    write(text, 140, line(i + 1), 48);
  });
  STEPS.forEach((text, i) => {
    const step = STEP_STARTS.indexOf(i);
    if (step >= 0) write(`${step + 1}.`, 48, line(i + 10), 48, "#b5472c");
    write(text, 140, line(i + 10), 48);
  });

  // The part that is worth ten cents.
  const y = line(18);
  const start = write("The secret:", 140, y, 52, "#b5472c") + 6;
  const end = write("1 tsp espresso powder.", start, y, 52);
  write("Tell nobody.", start, line(19), 48);
  g.strokeStyle = "#b5472c";
  g.lineWidth = 4;
  g.lineCap = "round";
  g.beginPath();
  g.moveTo(start, y + 15);
  g.bezierCurveTo(start + 110, y + 24, start + 260, y + 8, end - 20, y + 17);
  g.stroke();
  stamp(g, 850, 1268, 190);

  creases(g);
  return canvas;
}

/** Where the sheet was folded. */
export function creases(g: Ctx) {
  const { width, height, top, bottom } = SHEET;
  for (const crease of [top, height - bottom]) {
    const shade = g.createLinearGradient(0, crease - 22, 0, crease + 22);
    shade.addColorStop(0, "rgb(90 60 20 / 0)");
    shade.addColorStop(0.48, "rgb(90 60 20 / .17)");
    shade.addColorStop(0.52, "rgb(255 255 255 / .5)");
    shade.addColorStop(1, "rgb(255 255 255 / 0)");
    g.fillStyle = shade;
    g.fillRect(0, crease - 22, width, 44);
  }
}

/** The outside of the part that folds over the front. */
export function drawCover(): HTMLCanvasElement {
  const { width, top: height } = SHEET;
  const [canvas, g] = newCanvas(width, height);
  paper(g, width, height, 21);
  const random = rng(5);
  for (let row = 0; row < 6; row++) {
    for (let column = 0; column < 11; column++) {
      g.save();
      g.translate(column * 104 + (row % 2 ? 0 : 52) - 10, row * 92 + 14);
      g.rotate((row % 2 ? 0.35 : -2.6) + (random() - 0.5) * 0.14);
      g.scale(0.72, 0.72);
      // Printed by hand with a carved block, so the ink is uneven.
      g.globalAlpha = 0.86 + random() * 0.14;
      banana(g, row % 2 ? BANANA : "#d97f2b", null);
      g.restore();
    }
  }
  const size = 316;
  const [x, y] = [width / 2 - size / 2, height / 2 - size / 2];
  g.save();
  g.shadowColor = "rgb(50 25 5 / .4)";
  g.shadowBlur = 10;
  g.shadowOffsetY = 3;
  g.fillStyle = PAPER;
  g.fillRect(x, y, size, size);
  g.restore();
  g.strokeStyle = COCOA;
  g.lineWidth = 2;
  g.strokeRect(x + 13, y + 13, size - 26, size - 26);
  stamp(g, width / 2, height / 2, size * 0.94);
  return canvas;
}

/** The folded sheet on a coloured table, for the shop. */
export function drawPreview(
  cover: HTMLCanvasElement,
  table = "#3f6a5c",
  back = "#eadfc4",
): HTMLCanvasElement {
  const [canvas, g] = newCanvas(960, 600);
  g.fillStyle = table;
  g.fillRect(0, 0, 960, 600);
  const light = g.createRadialGradient(330, 120, 40, 480, 300, 700);
  light.addColorStop(0, "rgb(255 255 255 / .16)");
  light.addColorStop(1, "rgb(0 20 20 / .3)");
  g.fillStyle = light;
  g.fillRect(0, 0, 960, 600);
  g.translate(480, 322);
  g.rotate(-0.045);
  const width = 690;
  const height = (width * SHEET.top) / SHEET.width;
  const under = (width * (SHEET.height - SHEET.top - SHEET.bottom)) / SHEET.width;
  const sheet = (h: number, blur: number, paint: () => void) => {
    g.save();
    g.shadowColor = "rgb(0 15 12 / .5)";
    g.shadowBlur = blur;
    g.shadowOffsetX = blur / 3;
    g.shadowOffsetY = blur / 2;
    g.fillStyle = back;
    g.fillRect(-width / 2, -height / 2, width, h);
    g.restore();
    paint();
  };
  sheet(under, 34, () => {});
  sheet(height, 12, () => g.drawImage(cover, -width / 2, -height / 2, width, height));
  return canvas;
}
