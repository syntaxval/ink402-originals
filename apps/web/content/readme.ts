import { embedMark } from "../src/showcase/watermark.js";
import { type Ctx, newCanvas } from "./drawing.js";

const SANS = "-apple-system, 'SF Pro Display', Inter, 'Helvetica Neue', sans-serif";
const NIGHT = "#020617";
const COPIES = [
  { name: "Alice", id: "a11ce49bd2067fe1", rgb: [251, 191, 36] },
  { name: "Bob", id: "b0b9831ce57fa24d", rgb: [56, 189, 248] },
] as const;

async function load(src: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

/** What signing changed in the photo: brighter where a pixel changed more. */
function signatureOf(photo: HTMLImageElement, id: string, rgb: readonly number[]) {
  const [canvas, g] = newCanvas(photo.width, photo.height);
  g.drawImage(photo, 0, 0);
  const before = g.getImageData(0, 0, canvas.width, canvas.height);
  const after = g.getImageData(0, 0, canvas.width, canvas.height);
  embedMark(after, id);
  const { data } = after;
  for (let p = 0; p < data.length; p += 4) {
    const change = (data[p + 1] as number) - (before.data[p + 1] as number);
    const light = Math.min(1, 0.07 + Math.abs(change) / 9);
    for (let c = 0; c < 3; c++) data[p + c] = (rgb[c] as number) * light;
  }
  g.putImageData(after, 0, 0);
  return canvas;
}

/** Fill a box with the part of a picture that starts at `left`, `top` and is `width` wide. */
function show(
  g: Ctx,
  picture: CanvasImageSource,
  [left, top, width]: readonly [number, number, number],
  [x, y, w, h]: readonly [number, number, number, number],
) {
  g.drawImage(picture, left, top, width, (width * h) / w, x, y, w, h);
}

function label(g: Ctx, text: string, x: number, y: number, color: string) {
  g.font = `600 17px ${SANS}`;
  const width = g.measureText(text).width + 28;
  g.fillStyle = "rgb(2 6 23 / .85)";
  g.beginPath();
  g.roundRect(x, y, width, 34, 17);
  g.fill();
  g.strokeStyle = color;
  g.lineWidth = 1.5;
  g.stroke();
  g.fillStyle = "#f8fafc";
  g.fillText(text, x + 14, y + 23);
}

export async function draw(): Promise<[string, HTMLCanvasElement][]> {
  const [photo, recipe] = await Promise.all([
    load("/showcase/photo.jpg"),
    load("/showcase/recipe-preview.webp"),
  ]);
  const signatures = COPIES.map(({ id, rgb }) => signatureOf(photo, id, rgb));
  const css = (i: number) => `rgb(${COPIES[i]?.rgb.join(" ")})`;

  const [banner, g] = newCanvas(1280, 640);
  g.fillStyle = NIGHT;
  g.fillRect(0, 0, 1280, 640);
  g.fillStyle = "#f8fafc";
  g.font = `700 66px ${SANS}`;
  g.letterSpacing = "-2.4px";
  g.fillText("Sell the original.", 64, 264);
  g.fillStyle = "#fbbf24";
  g.fillText("Know every copy.", 64, 336);
  g.letterSpacing = "0px";
  g.fillStyle = "#94a3b8";
  g.font = `400 24px ${SANS}`;
  g.fillText("Photos, films and recipes, each signed", 66, 394);
  g.fillText("invisibly for its buyer. On Stellar.", 66, 429);
  const mountain = [330, 470, 800] as const;
  show(g, photo, mountain, [640, 0, 320, 320]);
  // The recipe picture is wide and the tile is square, so its first and last rows fill the rest.
  g.drawImage(recipe, 100, 0, 760, 1, 960, 0, 320, 35);
  g.drawImage(recipe, 100, recipe.height - 1, 760, 1, 960, 285, 320, 35);
  show(g, recipe, [100, 0, 760], [960, 34, 320, 252]);
  signatures.forEach((signature, i) => {
    show(g, signature, mountain, [640 + i * 320, 320, 320, 320]);
    label(g, `${COPIES[i]?.name}’s copy`, 656 + i * 320, 590, css(i));
  });

  const [close, c] = newCanvas(1280, 440);
  c.fillStyle = NIGHT;
  c.fillRect(0, 0, 1280, 440);
  const summit = [640, 500, 208] as const;
  c.imageSmoothingEnabled = false;
  [photo, ...signatures].forEach((picture, i) => {
    show(c, picture, summit, [i * 430, 0, 420, 440]);
    if (i) label(c, `Hidden in ${COPIES[i - 1]?.name}’s copy`, i * 430 + 16, 390, css(i - 1));
    else label(c, "What everybody sees", 16, 390, "#64748b");
  });
  return [
    ["banner.webp", banner],
    ["social-preview.png", banner],
    ["signature.webp", close],
  ];
}
