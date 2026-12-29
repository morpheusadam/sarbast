// In the opened program: a new owner signs up, brings a made-up Zhmeryar shop over and sees it.
// `node windows-import.mjs <shots> <file>` imports; without a file it checks the shop is still there.
import { createRequire } from "node:module";

const { chromium } = createRequire(new URL("../../ui/apps/web/package.json", import.meta.url))("@playwright/test");
const [shots, file] = process.argv.slice(2);
const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const page = browser
  .contexts()
  .flatMap((c) => c.pages())
  .find((p) => p.url().startsWith("http://127.0.0.1:87"));
if (!page) throw new Error("the app window is not open");
page.setDefaultTimeout(60_000);
const origin = new URL(page.url()).origin;

if (file) {
  await page.evaluate(async () => {
    const post = async (url, body) => {
      const headers = { "content-type": "application/json", "x-sotun": "1" };
      const r = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(`${url}: ${r.status} ${await r.text()}`);
    };
    const login = { email: "owner@example.test", password: `Pw-${crypto.randomUUID()}`, display_name: "Shop Owner" };
    await post("/api/v1/auth/signup", login);
    await post("/api/v1/tenants", { slug: "trial-shop", name: "Trial shop" });
    localStorage.setItem("sarbast.sotun.workspace", "trial-shop");
    localStorage.setItem("sarbast.locale", "fa");
  });
  await page.goto(`${origin}/setup`);
  // the move from Zhmeryar is offered once the shop edition is chosen
  await page.getByTestId("setup-company").fill("Trial shop");
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-edition-inventory").click();
  await page.getByTestId("setup-zhmeryar").click();
  await page.getByTestId("import-file").setInputFiles(file);
  await page.getByTestId("import-preview").waitFor();
  await page.screenshot({ path: `${shots}/import-1-preview.png` });
  if (await page.getByTestId("import-rate").count()) await page.getByTestId("import-rate").fill("95000");
  const start = Date.now();
  await page.getByTestId("import-start").click();
  await page.getByTestId("import-done").waitFor({ timeout: 300_000 });
  if (await page.getByTestId("import-differences").count()) throw new Error("the balances differ after the import");
  console.log(`imported in ${Math.round((Date.now() - start) / 1000)} s, every balance equal`);
  await page.screenshot({ path: `${shots}/import-2-done.png` });
  await page.getByTestId("import-open").click();
}
for (const screen of ["contacts", "sales", "items"]) {
  await page.goto(`${origin}/${screen}`);
  await page.locator("tbody tr").first().waitFor();
  console.log(`${screen}: ${await page.locator("tbody tr").count()} rows`);
  await page.screenshot({ path: `${shots}/${file ? "import-3" : "after-update"}-${screen}.png` });
}
await browser.close();
