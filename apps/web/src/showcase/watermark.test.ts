import { describe, expect, it } from "vitest";
import { embedMark, type Pixels, readMark } from "./watermark.js";

const ID = "deadbeef12345678";

function landscape(width: number, height: number): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, p = 0; y < height; y++) {
    for (let x = 0; x < width; x++, p += 4) {
      const ridge = y > height * (0.5 + 0.15 * Math.sin(x / 40)) ? 60 : 0;
      data[p] = 40 + (y / height) * 150 - ridge / 2;
      data[p + 1] = 60 + (y / height) * 90 + 20 * Math.cos(x / 30);
      data[p + 2] = 150 - ridge;
      data[p + 3] = 255;
    }
  }
  return { data, width, height };
}

function crop({ data, width }: Pixels, x: number, y: number, w: number, h: number): Pixels {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let row = 0; row < h; row++) {
    const start = ((y + row) * width + x) * 4;
    out.set(data.subarray(start, start + w * 4), row * w * 4);
  }
  return { data: out, width: w, height: h };
}

describe("image watermark", () => {
  it("reads back the ID it wrote", () => {
    const picture = landscape(480, 320);
    embedMark(picture, ID);
    expect(readMark(picture).autographId).toBe(ID);
  });

  it("changes no pixel by more than a few steps", () => {
    const before = landscape(480, 320);
    const after = landscape(480, 320);
    embedMark(after, ID);
    const largest = after.data.reduce(
      (most, value, i) => Math.max(most, Math.abs(value - (before.data[i] as number))),
      0,
    );
    expect(largest).toBeGreaterThan(0);
    expect(largest).toBeLessThan(16);
  });

  it("still finds the ID after a crop that is not on the grid", () => {
    const picture = landscape(480, 320);
    embedMark(picture, ID);
    expect(readMark(crop(picture, 37, 21, 251, 203)).autographId).toBe(ID);
  });

  it("finds nothing in a picture that was never signed", () => {
    expect(readMark(landscape(480, 320)).autographId).toBeNull();
  });
});
