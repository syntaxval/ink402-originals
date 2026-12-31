/**
 * Runs `picture.ts` in a worker. On the page itself, Chrome saves a canvas only when it is idle, which
 * took seven seconds while the progress bar was moving.
 */
import type { Work } from "./picture-worker.js";

let worker: Worker | undefined;
let last = 0;
const waiting = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (reason: unknown) => void }
>();

function start(): Worker {
  const started = new Worker(new URL("./picture-worker.ts", import.meta.url), { type: "module" });
  started.addEventListener("message", ({ data: { id, output, error } }) => {
    if (error) waiting.get(id)?.reject(new Error(error));
    else waiting.get(id)?.resolve(output);
    waiting.delete(id);
  });
  started.addEventListener("error", () => {
    for (const { reject } of waiting.values()) reject(new Error("Couldn't sign pictures here"));
    waiting.clear();
    worker = undefined;
  });
  return started;
}

const inWorker =
  <Name extends keyof Work>(name: Name) =>
  (...input: Parameters<Work[Name]>) => {
    worker ??= start();
    const id = ++last;
    const promise = new Promise<unknown>((resolve, reject) => {
      waiting.set(id, { resolve, reject });
    });
    worker.postMessage({ id, name, input });
    return promise as ReturnType<Work[Name]>;
  };

export const signPicture = inWorker("signPicture");
export const leakPicture = inWorker("leakPicture");
export const tracePicture = inWorker("tracePicture");
export const prepareForSale = inWorker("prepareForSale");
export const measurePicture = inWorker("measurePicture");
export const showMark = inWorker("showMark");
export const damagePicture = inWorker("damagePicture");
