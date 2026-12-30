import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Purchase } from "./purchases.js";
import { bitsOf, type Manifest, matchVideo, piecesFor } from "./video.js";

const BOB = "b0b5ca4e1eaf0402";
const sold = ["a11ce0f3916d2b58", BOB].map((autographId) => ({ autographId }) as Purchase);
const levelA = Array.from({ length: 64 }, (_, i) => (i % 5) - 4);
const levelB = levelA.map((level) => level + 6);
const levelsOf = (id: string) =>
  bitsOf(id).map((bit, i) => ((bit ? levelB : levelA)[i] as number) + (bit ? -1 : 1));

describe("the signed film", () => {
  it("puts a file together from the right slices", () => {
    const manifest = {
      header: 10,
      a: Array(64).fill(3),
      b: Array(64).fill(5),
    } as unknown as Manifest;
    const [header, first, second] = piecesFor(manifest, "8000000000000000");
    expect(header).toEqual({ version: 0, start: 0, end: 10 });
    expect(first).toEqual({ version: 1, start: 0, end: 5 });
    expect(second).toEqual({ version: 0, start: 13, end: 16 });
  });

  it("matches the files that are published", () => {
    const folder = new URL("../../public/showcase/", import.meta.url);
    const manifest: Manifest = JSON.parse(readFileSync(new URL("promo.json", folder), "utf8"));
    const total = (lengths: number[]) => lengths.reduce((sum, length) => sum + length, 0);
    const size = (name: string) => readFileSync(new URL(name, folder)).length;
    expect(size("promo-a.bin")).toBe(manifest.header + total(manifest.a));
    expect(size("promo-b.bin")).toBe(total(manifest.b));
    // Cloudflare Pages refuses larger files.
    expect(Math.max(size("promo-a.bin"), size("promo-b.bin"))).toBeLessThan(25 * 1024 * 1024);
  });

  it("names the buyer, also with a few wrong slices", () => {
    const levels = levelsOf(BOB);
    for (const i of [3, 20, 41, 60]) levels[i] = bitsOf(BOB)[i] ? -20 : 20;
    const match = matchVideo(levels, { levelA, levelB }, sold);
    expect(match.purchase?.autographId).toBe(BOB);
    expect(match.confidence).toBe(60 / 64);
  });

  it("names nobody when the copy was never sold", () => {
    const levels = levelsOf("0123456789abcdef");
    expect(matchVideo(levels, { levelA, levelB }, sold).purchase).toBeNull();
  });
});
