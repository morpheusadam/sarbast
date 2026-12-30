// The program is open with SARBAST_SITE_URL on this script's address: signs out, presses the sign-up
// button and waits for the computer's own browser to ask for the site. `node windows-site.mjs <shots>`
import { createServer } from "node:http";
import { createRequire } from "node:module";
const { chromium } = createRequire(new URL("../../ui/apps/web/package.json", import.meta.url))("@playwright/test");
const [shots] = process.argv.slice(2);
let asked;
const visit = new Promise((ok) => (asked = ok));
createServer((req, res) => {
  if (req.url === "/signup") asked(req.headers["user-agent"]);
  res.end("ok");
}).listen(9445, "127.0.0.1");
const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const page = browser
  .contexts()
  .flatMap((c) => c.pages())
  .find((p) => p.url().startsWith("http://127.0.0.1:87"));
await page.context().clearCookies();
await page.goto(new URL("/", page.url()).href);
await page.getByTestId("site-signup").click({ timeout: 60_000 });
const late = setTimeout(() => {
  console.error("no browser asked for the site");
  process.exit(1);
}, 60_000);
const agent = await visit;
clearTimeout(late);
if (!page.url().startsWith("http://127.0.0.1:87")) throw new Error(`the program itself left for ${page.url()}`);
await page.screenshot({ path: `${shots}/site-signup.png` });
console.log(`the sign-up button opened the site in ${agent}`);
process.exit(0);
