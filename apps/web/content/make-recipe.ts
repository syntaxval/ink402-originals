import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bytesOf, OUTPUT, openPage } from "./browser.js";

const page = await openPage("recipe.html");
mkdirSync(OUTPUT, { recursive: true });
for (const [name, dataUrl] of await page.run<[string, string][]>("window.files()")) {
  writeFileSync(join(OUTPUT, name), bytesOf(dataUrl));
  console.log(name);
}
await page.close();
