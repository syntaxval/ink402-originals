import * as picture from "./picture.js";

export type Work = typeof picture;

const { leakPicture, measurePicture, prepareForSale, signPicture, tracePicture } = picture;
const work = { leakPicture, measurePicture, prepareForSale, signPicture, tracePicture };

self.addEventListener("message", async ({ data: { id, name, input } }) => {
  try {
    const run = work[name as keyof typeof work] as (...values: unknown[]) => Promise<unknown>;
    self.postMessage({ id, output: await run(...input) });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : "It didn't work" });
  }
});
