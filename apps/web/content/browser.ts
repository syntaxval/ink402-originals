import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

export const CONTENT = dirname(fileURLToPath(import.meta.url));
export const OUTPUT = join(CONTENT, "../public/showcase");

/** Chrome from $CHROME_PATH, from Playwright or from Applications. */
function findChrome(): string {
  const cache = join(homedir(), "Library/Caches/ms-playwright");
  const shells = existsSync(cache)
    ? readdirSync(cache)
        .filter((name) => name.startsWith("chromium_headless_shell"))
        .sort()
        .reverse()
        .map((name) => join(cache, name, "chrome-headless-shell-mac-arm64/chrome-headless-shell"))
    : [];
  const found = [
    process.env.CHROME_PATH,
    ...shells,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].find((path) => path && existsSync(path));
  if (!found) throw new Error("Set CHROME_PATH to a Chrome or Chromium");
  return found;
}

export interface Page {
  run<T>(expression: string): Promise<T>;
  close(): Promise<void>;
}

/** Open a page of this folder in a browser without a window, and wait for `isReady`. */
export async function openPage(file: string): Promise<Page> {
  const server = await createServer({
    root: join(CONTENT, ".."),
    configFile: false,
    logLevel: "error",
    server: { port: 0 },
  });
  await server.listen();
  const origin = server.resolvedUrls?.local[0];
  const profile = mkdtempSync(join(tmpdir(), "ink402-content-"));
  const chrome = spawn(findChrome(), [
    "--headless",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "about:blank",
  ]);
  const debuggerUrl = await new Promise<string>((resolve, reject) => {
    chrome.once("error", reject);
    let log = "";
    chrome.stderr.on("data", (chunk) => {
      log += chunk;
      const match = /ws:\/\/([^/]+)\//.exec(log);
      if (match?.[1]) resolve(match[1]);
    });
  });
  const pages = (await (await fetch(`http://${debuggerUrl}/json`)).json()) as {
    type: string;
    webSocketDebuggerUrl: string;
  }[];
  const target = pages.find(({ type }) => type === "page");
  if (!target) throw new Error("The browser has no page");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));

  let last = 0;
  const waiting = new Map<number, (message: { result?: unknown; error?: unknown }) => void>();
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(String(data));
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  });
  const send = (method: string, params: object) =>
    new Promise<unknown>((resolve, reject) => {
      const id = ++last;
      waiting.set(id, ({ result, error }) =>
        error ? reject(new Error(JSON.stringify(error))) : resolve(result),
      );
      socket.send(JSON.stringify({ id, method, params }));
    });
  const run = async <T>(expression: string): Promise<T> => {
    const answer = (await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })) as {
      result: { value: T };
      exceptionDetails?: { exception?: { description?: string }; text: string };
    };
    if (answer.exceptionDetails) {
      const { exception, text } = answer.exceptionDetails;
      throw new Error(exception?.description ?? text);
    }
    return answer.result.value;
  };
  const close = async () => {
    socket.close();
    chrome.kill();
    await new Promise((resolve) => chrome.once("exit", resolve));
    await server.close();
    rmSync(profile, { recursive: true, force: true });
  };

  await send("Page.navigate", { url: `${origin}content/${file}` });
  for (let i = 0; !(await run<boolean>("window.isReady === true").catch(() => false)); i++) {
    if (i > 300) {
      await close();
      throw new Error(`${file} did not get ready`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return { run, close };
}

export function bytesOf(dataUrl: string): Buffer {
  return Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
}
