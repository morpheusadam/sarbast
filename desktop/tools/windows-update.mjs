// An older program is open: serves the new installer as its update, presses the button in the note and
// waits for the program to end by itself. `node windows-update.mjs <shots> <release folder>`
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";

const { chromium } = createRequire(new URL("../../ui/apps/web/package.json", import.meta.url))("@playwright/test");
const [shots, release] = process.argv.slice(2);
const setup = readdirSync(release).find((f) => f.endsWith("-setup.exe"));
const latest = JSON.parse(readFileSync(join(release, "latest.json"), "utf8"));
latest.platforms["windows-x86_64"].url = `http://127.0.0.1:9444/${setup}`;
let sent = false;
const server = createServer((req, res) => {
  if (req.url === "/latest.json") return res.end(JSON.stringify(latest));
  const file = readFileSync(join(release, setup));
  res.setHeader("content-length", file.length);
  res.end(file, () => (sent = true));
}).listen(9444, "127.0.0.1");

const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const page = browser
  .contexts()
  .flatMap((c) => c.pages())
  .find((p) => p.url().startsWith("http://127.0.0.1:87"));
await page.goto(new URL("/sales", page.url()).href);
await page.getByTestId("desktop-update").waitFor({ timeout: 60_000 });
await page.screenshot({ path: `${shots}/update-note.png` });
const gone = new Promise((ok) => browser.on("disconnected", ok));
await page.getByTestId("desktop-update-install").click();
// from 0.8.1 on it warns first that the program will close and open again
await page
  .getByTestId("desktop-update-confirm")
  .click({ timeout: 10_000 })
  .catch(() => console.log("no warning before the update"));
const late = setTimeout(async () => {
  console.error(`the program is still open; installer sent: ${sent}`);
  await page.screenshot({ path: `${shots}/update-stuck.png` }).catch(() => {});
  process.exit(1);
}, 150_000);
await gone;
clearTimeout(late);
server.close();
console.log(`${latest.version} was offered, downloaded and handed to the installer`);
process.exit(0);
