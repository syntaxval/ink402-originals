import { spawn } from "node:child_process";
import { once } from "node:events";
import { bytesOf, openPage } from "./browser.js";
import { FPS, SECONDS } from "./timing.js";

const [output, soundtrack] = process.argv.slice(2);
if (!output || !soundtrack) throw new Error("render-promo.ts <output.mp4> <soundtrack.wav>");

const page = await openPage("promo.html");
const ffmpeg = spawn(
  "ffmpeg",
  [
    ...["-v", "error", "-y", "-f", "image2pipe", "-c:v", "mjpeg", "-r", `${FPS}`, "-i", "pipe:0"],
    ...["-i", soundtrack, "-c:v", "libx264", "-preset", "medium", "-crf", "12"],
    ...["-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", "-f", "mov", output],
  ],
  { stdio: ["pipe", "inherit", "inherit"] },
);
for (let i = 0; i < FPS * SECONDS; i++) {
  const frame = bytesOf(await page.run<string>(`window.frame(${i / FPS})`));
  if (!ffmpeg.stdin.write(frame)) await once(ffmpeg.stdin, "drain");
}
ffmpeg.stdin.end();
const [code] = await once(ffmpeg, "exit");
await page.close();
if (code) throw new Error(`ffmpeg stopped with ${code}`);
