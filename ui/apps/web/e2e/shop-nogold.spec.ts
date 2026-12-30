import { expect, type Page, test } from "@playwright/test";

/**
 * The Sales & Inventory edition must never show a word of the gold trade, and must work with no
 * internet. Walks every screen it can reach, on the sample shop, in Persian and English.
 */
const WORDS = {
  en: /\b(gold|goldsmiths?|karats?|carats?|fineness|mithqals?|mesghal|melt|melted|melting|making (charge|fee|cost)s?|jewel\w*|bullion|silver|platinum|assay\w*|hallmark\w*|precious|metals?|wastage|(?<!Binance )coins?|ounces?)\b(?!-colou?r)/i,
  fa: /(?<!\p{L})(طلا(ی|ها|های|فروش|فروشی|ساز|سازی)?|عیار|مثقال|آب[‌ ]?شده|اجرت|زرگر(ی|ان)?|جواهر(ی|ات|فروشی)?|نقره|پلاتین|فلز(ات|ها)?|سکه(‌ها)?|مظنه|اونس|ذوب|قیراط)(?!\p{L})/u,
};

/** Addresses that no menu link leads to, or that only a button opens. */
const SEEDS = [
  ..."/ /inbox /smart /sales /sales/new /purchases /purchases/new /counter /expenses /items /items?new=1".split(" "),
  ..."/stock /stock/count /stock/transfers /warehouses /prices /labels /order /barcode-manager".split(" "),
  ..."/contacts /contacts?new=1 /contacts/debts /contacts/follow-ups /portal /club /messages /credit-pay".split(" "),
  ..."/money /money?new=receipt /money?new=payment /cheques /instalments /bank-rec /cash-count /pos".split(" "),
  ..."/pos-settlement /documents /journal /journal/new /accounts /ledger /opening /close /reports".split(" "),
  ..."/audit /shop-import /import /import/zhmeryar /import-wizard /assistant /help /calendar /webcam".split(" "),
  ..."/currency-rates /transfer-reading /account-review /widgets-reset /tax-portal /developer".split(" "),
];
const SECTIONS = (
  "essentials company ownerprefs numbering lists companies country rates market preferences setupprefs " +
  "alertprefs sms print printprefs users account devices appearance lookprefs inputprefs sheetprefs " +
  "scanprefs backup attachments modules ai"
).split(" ");

/** Buttons that open something more to read; nothing that saves or deletes. */
const OPENERS = [
  "[role=tab]",
  "[role=combobox]",
  "button[aria-haspopup]",
  "summary",
  "button[data-testid*=new]",
  "button[data-testid*=more]",
  "button[data-testid*=print]",
  "button[data-testid*=export]",
  "button[data-testid*=share]",
].join(",");

/** Everything a person can read on the page: text, hints, names of icons. */
function readPage(page: Page): Promise<string> {
  return page.evaluate(() => {
    const out: string[] = [document.title];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.parentElement?.closest("script,style")) out.push(n.textContent ?? "");
    }
    // what the test itself typed into the settings search is not the app's text
    const fields = "[placeholder],[title],[aria-label],[alt],input,textarea";
    for (const el of document.querySelectorAll(fields)) {
      for (const a of ["placeholder", "title", "aria-label", "alt"]) out.push(el.getAttribute(a) ?? "");
      // the settings search box holds the words this test typed itself
      if (
        el instanceof HTMLTextAreaElement ||
        (el instanceof HTMLInputElement && el.dataset.testid !== "settings-search")
      )
        out.push(el.value);
    }
    return out.filter((s) => s.trim()).join("\n");
  });
}

for (const locale of ["fa", "en"] as const) {
  test(`no word of the gold trade on any shop screen (${locale})`, async ({ page, browserName, baseURL }) => {
    test.skip(browserName !== "chromium", "the texts are the same in every browser");
    test.setTimeout(900_000);
    const found = new Map<string, string>();
    const outside = new Set<string>();
    const own = new URL(baseURL ?? "http://localhost").origin;
    page.on("request", (r) => {
      const url = new URL(r.url());
      if (/^(https?|wss?):$/.test(url.protocol) && url.host !== new URL(own).host) outside.add(url.host);
    });
    await page.addInitScript((l) => {
      if (sessionStorage.getItem("e2e-init")) return;
      localStorage.clear();
      localStorage.setItem("sarbast.locale", l);
      localStorage.setItem("sarbast.mock.edition", "inventory");
      sessionStorage.setItem("e2e-init", "1");
    }, locale);

    const read = async (where: string) => {
      for (const line of (await readPage(page)).split("\n")) {
        const hit = WORDS[locale].exec(line);
        if (!hit) continue;
        const key = `${hit[0]} | ${line.trim().slice(0, 100)}`;
        if (!found.has(key)) console.log(locale, where, key);
        found.set(key, where);
      }
    };
    const settle = async () => {
      // the mock answers in ~150 ms
      await page.waitForTimeout(500);
      await page
        .locator("main [aria-busy=true]")
        .first()
        .waitFor({ state: "detached", timeout: 3_000 })
        .catch(() => {});
    };
    // moving inside the app keeps the sample books and is far faster than a reload
    const visit = async (to: string) => {
      await page.evaluate((path) => {
        history.pushState({}, "", path);
        dispatchEvent(new PopStateEvent("popstate"));
      }, to);
      await settle();
    };
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    const queue = [...SEEDS, ...SECTIONS.map((s) => `/settings/${s}`), "/settings"];
    const seen = new Set<string>();
    const opened = new Set<string>();
    const shapes = new Map<string, number>();
    for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
      if (seen.has(at)) continue;
      seen.add(at);
      await visit(at);
      await read(at);
      // follow links, two records of each kind are enough
      for (const href of await page.locator("a[href^='/']").evaluateAll((a) => a.map((x) => x.getAttribute("href")))) {
        if (!href || seen.has(href) || queue.includes(href)) continue;
        const shape = href.replace(/\?.*$/, "*").replace(/\/[^/]*\d[^/]*/g, "/*");
        const n = shapes.get(shape) ?? 0;
        if (shape.startsWith("/reports/") || n < 2) {
          shapes.set(shape, n + 1);
          queue.push(href);
        }
      }
      const url = page.url();
      const openers = Math.min(await page.locator(OPENERS).count(), 40);
      for (let i = 0; i < openers; i++) {
        const button = page.locator(OPENERS).nth(i);
        if (!(await button.isVisible()) || !(await button.isEnabled())) continue;
        // the header and its like come back on every screen: each is opened once
        const name = await button.evaluate((el) => `${el.getAttribute("data-testid")}|${el.textContent}`);
        if (opened.has(name)) continue;
        opened.add(name);
        await button.click({ timeout: 1_000 }).catch(() => {});
        await page.waitForTimeout(150);
        await read(`${at} (button ${i})`);
        await page.keyboard.press("Escape");
        if (page.url() !== url) {
          await visit(at);
        }
      }
    }

    // the command palette and the list of keyboard shortcuts
    await visit("/");
    await page.keyboard.press("Control+k");
    await page.waitForTimeout(500);
    await read("command palette");
    await page.keyboard.press("Escape");
    // the help sheet with its shortcuts and tips, then the about box and the release notes
    await page.keyboard.press("F1");
    await page.waitForTimeout(500);
    await read("help sheet");
    await page.getByTestId("about-open").click({ timeout: 10_000 });
    await page.waitForTimeout(500);
    await read("about");
    await page.getByTestId("whats-new-open").click({ timeout: 10_000 });
    await page.waitForTimeout(500);
    await read("release notes");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+j");
    await page.waitForTimeout(800);
    await read("assistant panel");
    await page.keyboard.press("Escape");

    // settings search (on the fuller screens) must not lead to a hidden setting
    await page.evaluate(() => localStorage.setItem("sarbast.shop.screens", "full"));
    await visit("/");
    await visit("/settings");
    const search = page.getByTestId("settings-search");
    for (const q of locale === "fa"
      ? ["طلا", "عیار", "مثقال", "فلز", "وزن"]
      : ["gold", "karat", "mithqal", "metal", "weight"]) {
      await search.fill(q);
      await page.waitForTimeout(250);
      await read(`settings search "${q}"`);
    }

    await page.evaluate(() => localStorage.removeItem("sarbast.shop.screens"));

    // the printed paper of a sale, which no menu links to
    const sale = [...seen].map((path) => /^\/sales\/(?!new)([^/?]+)$/.exec(path)?.[1]).find(Boolean);
    expect(sale, "a sale to print").toBeDefined();
    await visit(`/print/${sale}`);
    await read("printed sale");

    // the empty states of a shop that has just opened
    await page.evaluate(() => localStorage.setItem("sarbast.mock.fresh", "1"));
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    for (const path of SEEDS) {
      await visit(path);
      await read(`new shop ${path}`);
    }

    expect(seen.size).toBeGreaterThan(SEEDS.length);
    expect.soft([...outside]).toEqual([]);
    expect([...found].map(([hit, where]) => `${where}: ${hit}`)).toEqual([]);
  });
}
