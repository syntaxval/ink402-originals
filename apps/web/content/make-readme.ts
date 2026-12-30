import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { bytesOf, CONTENT, openPage } from "./browser.js";

const page = await openPage("readme.html");
for (const [name, dataUrl] of await page.run<[string, string][]>("window.files()")) {
  writeFileSync(join(CONTENT, "../../../docs/images", name), bytesOf(dataUrl));
  console.log(name);
}
await page.close();
