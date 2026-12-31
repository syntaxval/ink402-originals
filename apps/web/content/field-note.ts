import { inkMark, tint } from "./art.js";
import { type Ctx, newCanvas, rng } from "./drawing.js";
import { creases, paper, SHEET } from "./recipe.js";

/** A field note about photographing frost, on graph paper. It folds like the recipe. */
const PAPER = "#eef3f4";
const INK = "#1d3557";
const SUN = "#d9622b";
const NIGHT = "#16304f";
const ICE = "#dcecf5";
const MARK = 902;

const TITLE = "Frost before breakfast";
const SUBTITLE = "How to photograph hoarfrost with the phone you have";
const WHEN = [
  "Go after a clear, still night below",
  "freezing. Fog the evening before helps.",
  "Be there at sunrise. An hour later it drips.",
];
/** Two lines for each step. */
const STEPS = [
  ["Keep the plant between you and the sun.", "The ice lights up from behind."],
  ["Hide half of the sun behind a stem.", "What is left turns into a star."],
  ["Tap the ice to focus, then slide the", "brightness down until it sparkles."],
  ["Find a dark background. White frost", "on a white sky is just a white sky."],
] as const;

function branch(g: Ctx, length: number) {
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(0, -length);
  for (const [at, size] of [
    [0.42, 0.3],
    [0.66, 0.24],
    [0.86, 0.13],
  ] as const) {
    for (const side of [-1, 1]) {
      g.moveTo(0, -length * at);
      g.lineTo(side * length * size * 0.87, -length * (at + size * 0.5));
    }
  }
  g.stroke();
}

/** An ice crystal around the origin. */
function crystal(g: Ctx, radius: number) {
  g.save();
  for (let i = 0; i < 6; i++) {
    branch(g, radius);
    g.rotate(Math.PI / 3);
  }
  g.restore();
}

/** A bent stem with ice needles on it. */
function frostyStem(g: Ctx, from: readonly number[], random: () => number) {
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0, x2 = 0, y2 = 0] = from;
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(x0, y0);
  g.quadraticCurveTo(x1, y1, x2, y2);
  g.stroke();
  g.lineWidth = 1.7;
  g.beginPath();
  for (let t = 0.06; t <= 1; t += 0.035) {
    const x = (1 - t) ** 2 * x0 + 2 * t * (1 - t) * x1 + t * t * x2;
    const y = (1 - t) ** 2 * y0 + 2 * t * (1 - t) * y1 + t * t * y2;
    const along = Math.atan2(
      (1 - t) * (y1 - y0) + t * (y2 - y1),
      (1 - t) * (x1 - x0) + t * (x2 - x1),
    );
    for (const side of [-1, 1]) {
      const angle = along + side * (1.1 + random() * 0.5);
      const size = 9 + random() * 9;
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(angle) * size, y + Math.sin(angle) * size);
    }
  }
  g.stroke();
}

/** Where to stand: the sun, the plant and the phone in one line. */
function drawPlan(g: Ctx, random: () => number, write: Write) {
  const ground = 742;
  g.lineCap = "round";
  g.strokeStyle = INK;
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(90, ground);
  g.bezierCurveTo(300, ground - 10, 620, ground + 10, 912, ground - 2);
  g.stroke();

  const [sunX, sunY] = [205, 640];
  g.fillStyle = SUN;
  g.beginPath();
  g.arc(sunX, sunY, 34, 0, 7);
  g.fill();
  g.strokeStyle = SUN;
  g.lineWidth = 4;
  g.beginPath();
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2;
    const [inner, outer] = [48, i % 2 ? 62 : 74];
    g.moveTo(sunX + Math.cos(angle) * inner, sunY + Math.sin(angle) * inner);
    g.lineTo(sunX + Math.cos(angle) * outer, sunY + Math.sin(angle) * outer);
  }
  g.stroke();

  g.setLineDash([3, 13]);
  g.beginPath();
  g.moveTo(300, sunY);
  g.lineTo(430, sunY);
  g.moveTo(600, sunY);
  g.lineTo(752, sunY);
  g.stroke();
  g.setLineDash([]);

  g.strokeStyle = INK;
  for (const stem of [
    [512, ground, 520, 640, 506, 548],
    [514, 660, 536, 572, 588, 606],
    [514, 690, 480, 600, 440, 652],
    [510, 600, 540, 520, 572, 552],
    [510, 620, 476, 530, 450, 570],
  ]) {
    frostyStem(g, stem, random);
  }

  g.lineWidth = 4;
  g.fillStyle = PAPER;
  g.beginPath();
  g.roundRect(776, sunY - 52, 30, 104, 8);
  g.fill();
  g.stroke();
  g.fillStyle = INK;
  g.beginPath();
  g.arc(776, sunY - 32, 6, 0, 7);
  g.fill();

  write("sun", 178, 540, 42, SUN);
  write("ice", 600, 528, 42);
  write("you", 828, 652, 42);
}

type Write = (text: string, x: number, y: number, size: number, color?: string) => number;

export function drawNote(): HTMLCanvasElement {
  const { width, height } = SHEET;
  const [canvas, g] = newCanvas(width, height);
  const random = rng(29);
  paper(g, width, height, 31, PAPER);

  g.lineWidth = 1;
  for (let at = 25; at < height; at += 25) {
    g.strokeStyle = at % 125 ? "rgb(60 120 160 / .13)" : "rgb(60 120 160 / .26)";
    g.beginPath();
    g.moveTo(0, at);
    g.lineTo(width, at);
    if (at < width) {
      g.moveTo(at, 0);
      g.lineTo(at, height);
    }
    g.stroke();
  }

  const write: Write = (text, x, y, size, color = INK) => {
    g.fillStyle = color;
    g.font = `${size}px "La Belle Aurore"`;
    let at = x;
    for (const word of text.split(" ")) {
      g.globalAlpha = 0.88 + random() * 0.12;
      g.fillText(word, at, y + (random() - 0.5) * 3);
      at += g.measureText(`${word} `).width;
    }
    g.globalAlpha = 1;
    return at;
  };

  write(TITLE, 84, 138, 88);
  g.fillStyle = SUN;
  g.font = 'italic 34px "EB Garamond"';
  g.fillText(SUBTITLE, 88, 196);
  WHEN.forEach((text, i) => {
    write(text, 88, 280 + i * 56, 48);
  });

  drawPlan(g, random, write);

  STEPS.forEach((lines, i) => {
    const y = 814 + i * 112;
    write(`${i + 1}.`, 40, y, 48, SUN);
    lines.forEach((text, row) => {
      write(text, 96, y + row * 50, 46);
    });
  });

  // The part that is worth the money.
  const y = 1290;
  const start = write("The secret:", 88, y, 54, SUN) + 6;
  const end = write("hold your breath.", start, y, 54);
  write("It's warm, and it melts the ice.", 88, y + 58, 46);
  g.strokeStyle = SUN;
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(start, y + 14);
  g.bezierCurveTo(start + 90, y + 22, start + 210, y + 7, end - 20, y + 15);
  g.stroke();
  g.drawImage(tint(inkMark(MARK), INK), 792, 1196, 170, 170);

  creases(g);
  return canvas;
}

/** The outside of the part that folds over the front. */
export function drawNoteCover(): HTMLCanvasElement {
  const { width, top: height } = SHEET;
  const [canvas, g] = newCanvas(width, height);
  paper(g, width, height, 37, NIGHT);
  const random = rng(17);
  g.lineCap = "round";
  g.strokeStyle = ICE;
  for (let row = 0; row < 6; row++) {
    for (let column = 0; column < 10; column++) {
      const isLarge = (row + column) % 2 === 0;
      g.save();
      g.translate(column * 112 + (row % 2 ? 0 : 56) - 28, row * 96 + 2);
      g.rotate(random() * 0.5);
      g.globalAlpha = 0.72 + random() * 0.28;
      g.lineWidth = isLarge ? 3.6 : 2.6;
      crystal(g, isLarge ? 46 : 25);
      g.restore();
    }
  }
  const [w, h] = [700, 236];
  const [x, y] = [(width - w) / 2, (height - h) / 2];
  g.save();
  g.shadowColor = "rgb(0 10 25 / .5)";
  g.shadowBlur = 10;
  g.shadowOffsetY = 3;
  g.fillStyle = PAPER;
  g.fillRect(x, y, w, h);
  g.restore();
  g.strokeStyle = INK;
  g.lineWidth = 2;
  g.strokeRect(x + 12, y + 12, w - 24, h - 24);
  g.textAlign = "center";
  g.fillStyle = SUN;
  g.font = 'italic 34px "EB Garamond"';
  g.fillText("A field note", width / 2, y + 82);
  g.fillStyle = INK;
  g.font = '66px "La Belle Aurore"';
  g.fillText(TITLE, width / 2, y + 160);
  return canvas;
}
