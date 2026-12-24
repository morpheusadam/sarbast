import { readFileSync } from "node:fs";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { ACCOUNT_FILE, STORAGE_STATE } from "./global-setup";

const slug = () => (JSON.parse(readFileSync(ACCOUNT_FILE, "utf8")) as { slug: string }).slug;
const HEADERS = { "x-sotun": "1", "content-type": "application/json" };

type Row = { id: string; version: number } & Record<string, unknown>;

async function first(api: APIRequestContext, path: string, filter?: Record<string, unknown>): Promise<Row | undefined> {
  const params: Record<string, string> = { limit: "1" };
  if (filter) params.filter = JSON.stringify(filter);
  const found = await api.get(`/api/v1/t/${slug()}/${path}`, { params });
  expect(found.ok(), await found.text()).toBe(true);
  return ((await found.json()) as { items?: Row[] }).items?.[0];
}

/** Find a record by one field, or create it. */
async function ensure(api: APIRequestContext, path: string, key: string, fields: Record<string, unknown>) {
  const found = await first(api, path, { [key]: fields[key] });
  if (found) return found.id;
  const made = await api.post(`/api/v1/t/${slug()}/${path}`, {
    headers: HEADERS,
    data: fields,
  });
  expect(made.ok(), await made.text()).toBe(true);
  return ((await made.json()) as { id: string }).id;
}

async function cap(api: APIRequestContext, id: string, input: unknown) {
  const r = await api.post(`/api/v1/t/${slug()}/cap/${id}`, {
    headers: HEADERS,
    data: input,
  });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}

/** Base unit, company, open period and the gold switch: what every gold document needs. */
async function goldBooks(api: APIRequestContext) {
  const iqd = await ensure(api, "ledger/unit", "code", {
    code: "IQD",
    name: "Iraqi dinar",
    kind: "currency",
    scale: 0,
  });
  await ensure(api, "ledger/period", "code", {
    code: "2026",
    start_date: "2026-01-01",
    end_date: "2026-12-31",
    state: "open",
  });
  const company = await first(api, "setup/company");
  if (!company) {
    const made = await api.post(`/api/v1/t/${slug()}/setup/company`, {
      headers: HEADERS,
      data: { name: "E2E gold shop", base_unit: iqd },
    });
    expect(made.ok(), await made.text()).toBe(true);
  } else if (!company.base_unit) {
    const r = await api.patch(`/api/v1/t/${slug()}/setup/company/${company.id}`, {
      headers: { ...HEADERS, "if-match": `"${company.version}"` },
      data: { base_unit: iqd },
    });
    expect(r.ok(), await r.text()).toBe(true);
  }
  const flag = await first(api, "setup/module_flag", { key: "gold" });
  if (!flag) {
    await ensure(api, "setup/module_flag", "key", {
      key: "gold",
      enabled: true,
    });
  } else if (!flag.enabled) {
    const r = await api.patch(`/api/v1/t/${slug()}/setup/module_flag/${flag.id}`, {
      headers: { ...HEADERS, "if-match": `"${flag.version}"` },
      data: { enabled: true },
    });
    expect(r.ok(), await r.text()).toBe(true);
  }
}

test.describe("gold (real backend)", () => {
  test.use({ storageState: STORAGE_STATE });

  test("rates saved on the screen reach the backend", async ({ page }) => {
    const api = page.request;
    await goldBooks(api);
    await cap(api, "sb_gold.rate.set", {
      karats: [{ karat: 21, buy_minor: "95000", sell_minor: "100000" }],
      ounce_minor: "465025",
    });

    await page.goto("/gold/rates");
    await expect(page.getByTestId("gold-rates")).toBeVisible();
    await expect(page.getByTestId("chart-gold-rate")).toBeVisible();
    await expect(page.getByTestId("chart-gold-ounce")).toBeVisible();
    await expect(page.getByTestId("rate-ounce")).toHaveValue("4650.25");
    const sell = page.getByTestId("rate-sell-21");
    await expect(sell).toHaveValue("100000");
    await sell.fill("101000");
    await page.getByTestId("rates-save").click();
    await expect
      .poll(async () => {
        const today = (await cap(api, "sb_gold.rate.today", {})) as {
          karats: { karat: number; sell: { minor: string } }[];
        };
        return today.karats.find((k) => k.karat === 21)?.sell.minor;
      })
      .toBe("101000");
  });

  test("a piece registered at intake shows in the tag list", async ({ page }) => {
    await goldBooks(page.request);
    await ensure(page.request, "setup/number_series", "key", {
      key: "journal",
      prefix: "J-",
      next: 1,
      padding: 6,
    });
    const tag = `E2E-${Date.now().toString(36)}`;

    await page.goto("/gold/tags");
    await page.getByTestId("tags-intake").click();
    const dialog = page.getByTestId("tag-intake");
    await dialog.getByTestId("tag-name").fill("E2E bangle");
    await dialog.getByTestId("tag-weight").fill("7.5");
    await dialog.getByTestId("tag-showcase").fill("E2E window");
    await dialog.locator('input[dir="ltr"]').last().fill(tag);
    await dialog.locator('button[type="submit"]').click();
    await expect(dialog.getByTestId("intake-review-totals")).toContainText("7.5");
    await dialog.locator('button[type="submit"]').click();
    await expect(dialog).toBeHidden();
    await page.getByTestId("tags-batches").click();
    await expect(page.getByTestId("tag-batches-list")).toContainText(tag);
    await page.keyboard.press("Escape");
    await page.getByTestId("tags-tools").click();
    const tools = page.getByTestId("tag-tools");
    await tools.getByTestId("tools-field").selectOption("colour");
    await tools.getByTestId("tools-value").fill("E2E rose");
    await tools.getByTestId("tools-codes").fill(tag);
    await tools.getByTestId("tools-preview").click();
    await expect(tools.getByTestId("tools-result")).toContainText("1");
    await tools.locator('button[type="submit"]').click();
    await expect(tools.getByTestId("tools-result")).toContainText("1");
    await page.keyboard.press("Escape");
    await page.getByTestId("tags-table").getByRole("searchbox").fill(tag);
    const row = page.getByTestId("tags-table").getByRole("row").filter({ hasText: tag });
    await expect(row).toContainText("E2E window");
    await expect(row).toContainText("E2E bangle");

    await row.locator("button:has(svg.lucide-pencil)").click();
    const field = page.getByTestId("tag-edit").getByTestId("photo-field");
    await field.getByTestId("photo-file").setInputFiles({
      name: "bangle.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      ),
    });
    await expect(field.getByRole("img")).toHaveAttribute("src", /^data:image\/jpeg;base64,/);
  });

  test("the cash-box report lists stock per group and opens the pieces of a group", async ({ page }) => {
    await goldBooks(page.request);
    await ensure(page.request, "setup/number_series", "key", {
      key: "journal",
      prefix: "J-",
      next: 1,
      padding: 6,
    });
    const tag = `GRP-${Date.now().toString(36)}`;
    await page.goto("/gold/tags");
    await page.getByTestId("tags-intake").click();
    const dialog = page.getByTestId("tag-intake");
    await dialog.getByTestId("tag-name").fill("E2E group ring");
    await dialog.getByTestId("tag-weight").fill("3.2");
    await dialog.locator('input[dir="ltr"]').last().fill(tag);
    await dialog.locator('button[type="submit"]').click();
    await dialog.locator('button[type="submit"]').click();
    await expect(dialog).toBeHidden();
    await page.goto("/gold/reports/box_status");
    const groups = page.getByTestId("box-groups");
    await expect(groups).toBeVisible();
    await groups.getByRole("button").first().click();
    await expect(page.getByTestId("box-group-piece").first()).toBeVisible();
  });

  test("a saved batch shows its totals, takes a photo and prints labels", async ({ page }) => {
    await goldBooks(page.request);
    const tag = `AFT-${Date.now().toString(36)}`;
    await page.goto("/gold/tags");
    await page.getByTestId("tags-intake").click();
    const dialog = page.getByTestId("tag-intake");
    await dialog.getByTestId("tag-name").fill("E2E chain");
    await dialog.getByTestId("tag-weight").fill("4.25");
    await dialog.locator('input[dir="ltr"]').last().fill(tag);
    await expect(dialog.getByTestId("intake-totals")).toContainText("4.25");
    await dialog.getByTestId("intake-after-save").click();
    await dialog.locator('button[type="submit"]').click();
    await dialog.locator('button[type="submit"]').click();
    const done = page.getByTestId("intake-done");
    await expect(done).toContainText(tag);
    await expect(done.getByTestId("intake-done-totals")).toContainText("4.25");
    await done.getByTestId("photo-file").setInputFiles({
      name: "chain.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      ),
    });
    await expect(done.getByRole("img").first()).toHaveAttribute("src", /^data:image\/jpeg;base64,/);
    await page.getByTestId("intake-done-labels").click();
    await expect(page.getByTestId("label-dialog")).toContainText(tag);
  });
  test("a label-only piece with a percent wage is printed to the list and deleted", async ({ page }) => {
    const tag = `LBL-${Date.now().toString(36)}`;
    await page.goto("/gold/tags");
    await page.getByTestId("tags-label-only").click();
    const dialog = page.getByTestId("tag-intake");
    await dialog.getByTestId("tag-name").fill("E2E sample");
    await dialog.getByTestId("tag-weight").fill("3.2");
    await dialog.getByTestId("tag-stone-weight").fill("0.2");
    await dialog.getByTestId("tag-wage-mode").selectOption("percent");
    await dialog.getByTestId("tag-percent").fill("7");
    await dialog.getByTestId("tag-base-code").fill("E2E-BASE");
    await dialog.locator('input[dir="ltr"]').last().fill(tag);
    await dialog.locator('button[type="submit"]').click();
    await expect(dialog).toBeHidden();
    await page.getByTestId("tags-table").getByRole("searchbox").fill(tag);
    const row = page.getByTestId("tags-table").getByRole("row").filter({ hasText: tag });
    await expect(row).toContainText("%");
    await row.locator("button:has(svg.lucide-trash-2)").click();
    await page.getByTestId("tag-delete").locator('button[type="submit"]').click();
    await expect(row).toHaveCount(0);
  });

  test("a piece moves to a showcase and the showcase is counted", async ({ page }) => {
    const api = page.request;
    await goldBooks(api);
    await ensure(api, "setup/number_series", "key", { key: "journal", prefix: "J-", next: 1, padding: 6 });
    const tag = `MV-${Date.now().toString(36)}`.toUpperCase();
    await cap(api, "sb_gold.tag.intake", { rows: [{ tag, name: "Moved ring", karat: 21, weight: "2" }] });

    const showcase = `W-${tag}`;

    await page.goto("/gold/tags");
    await page.getByTestId("tags-move").click();
    await page.getByTestId("tagdoc-scan").fill(tag);
    await page.getByTestId("tagdoc-scan").press("Enter");
    await page.getByTestId("tagdoc-to").fill(showcase);
    await page.getByTestId("tag-move").locator('button[type="submit"]').click();
    await expect(page.getByTestId("tag-move")).toBeHidden();

    await page.getByTestId("tags-count").click();
    await page.getByTestId("tagdoc-scan").fill("NOT-A-TAG");
    await page.getByTestId("tagdoc-scan").press("Enter");
    await page.getByTestId("tag-count").locator('button[type="submit"]').click();
    await expect(page.getByTestId("tagdoc-unknown")).toContainText("NOT-A-TAG");
    await expect(page.getByTestId("tagdoc-missing")).toContainText(tag);
  });

  test("a piece goes to repair and comes back with its new weight", async ({ page }) => {
    const api = page.request;
    await goldBooks(api);
    await ensure(api, "setup/number_series", "key", { key: "journal", prefix: "J-", next: 1, padding: 6 });
    const tag = `RP-${Date.now().toString(36)}`.toUpperCase();
    await cap(api, "sb_gold.tag.intake", { rows: [{ tag, name: "Repair ring", karat: 21, weight: "4" }] });

    await page.goto("/gold/tags");
    await page.getByTestId(`tag-repair-${tag}`).click();
    await page.getByTestId("tag-repair").locator('button[type="submit"]').click();
    await expect(page.getByTestId("tag-repair")).toBeHidden();

    await page.getByTestId(`tag-back-${tag}`).click();
    await page.getByTestId("repair-weight").fill("3.8");
    await page.getByTestId("tag-repair").locator('button[type="submit"]').click();
    await expect(page.getByTestId("tag-repair")).toBeHidden();
    await expect(page.getByTestId(`tag-back-${tag}`)).toHaveCount(0);
    const list = (
      (await await cap(api, "sb_gold.tag.list", {})) as { weight: string; tag: string; repair_before: string }[]
    ).find((x) => x.tag === tag);
    expect(list?.weight).toBe("3.8");
    expect(list?.repair_before).toBe("4");
  });

  test("a gold voucher saved on the screen reaches the backend", async ({ page }) => {
    const api = page.request;
    await goldBooks(api);
    await ensure(api, "setup/number_series", "key", { key: "journal", prefix: "J-", next: 1, padding: 6 });
    const name = `E2E party ${Date.now().toString(36)}`;
    const party = await ensure(api, "party/party", "code", { code: name.replace(/ /g, "-"), name, kind: "customer" });

    await page.goto("/gold/vouchers");
    await page.getByTestId("voucher-party").fill(name);
    await page.getByTestId("voucher-party").press("Enter");
    await page.getByTestId("voucher-weight").fill("2.5");
    await page.getByTestId("voucher-add").click();
    await expect(page.getByTestId("voucher-lines")).toBeVisible();
    await page.getByTestId("voucher-save").click();
    await expect
      .poll(async () => {
        const found = (await cap(api, "sb_gold.voucher.list", {})) as unknown;
        const text = JSON.stringify(found);
        return text.includes(party) || text.includes(name);
      })
      .toBe(true);
  });

  test("silver on the voucher screen is kept apart from gold", async ({ page }) => {
    const api = page.request;
    await goldBooks(api);
    await ensure(api, "setup/number_series", "key", { key: "journal", prefix: "J-", next: 1, padding: 6 });
    const name = `E2E silver ${Date.now().toString(36)}`;
    const party = await ensure(api, "party/party", "code", { code: name.replace(/ /g, "-"), name, kind: "customer" });

    await page.goto("/gold/vouchers");
    await page.getByTestId("voucher-party").fill(name);
    await page.getByTestId("voucher-party").press("Enter");
    await page.getByTestId("voucher-metal").selectOption("silver");
    await expect(page.getByTestId("voucher-fineness")).toHaveValue("925");
    await page.getByTestId("voucher-weight").fill("100");
    await page.getByTestId("voucher-add").click();
    await page.getByTestId("voucher-save").click();
    await expect
      .poll(async () => (await cap(api, "sb_gold.party.account", { party_id: party })) as unknown)
      .toMatchObject({ silver: "-92.5", metal: "0" });
    await expect(page.getByTestId("voucher-metal-stock")).toBeVisible();
  });

  test("conditional gold is received and graded on the screen", async ({ page }) => {
    const api = page.request;
    await goldBooks(api);
    await ensure(api, "setup/number_series", "key", { key: "journal", prefix: "J-", next: 1, padding: 6 });
    const name = `E2E assay ${Date.now().toString(36)}`;
    await ensure(api, "party/party", "code", { code: name.replace(/ /g, "-"), name, kind: "customer" });

    await page.goto("/gold/assay");
    await page.getByTestId("assay-party").fill(name);
    await page.getByTestId("assay-party").press("Enter");
    await page.getByTestId("assay-weight").fill("10");
    await page.getByTestId("assay-receive").click();
    const row = page.getByTestId("assay-table").getByRole("row").filter({ hasText: name });
    await row.getByRole("button").first().click();
    await page.getByTestId("assay-purity").fill("741.2");
    await page.getByTestId("assay-result-dialog").locator('button[type="submit"]').click();
    await expect
      .poll(async () => JSON.stringify(await cap(api, "sb_gold.assay.list", {})))
      .toContain('"purity":"741.2"');
  });

  test("workshop gold goes out and finished work comes back with a charge", async ({ page }) => {
    const api = page.request;
    await goldBooks(api);
    const iqd = await ensure(api, "ledger/unit", "code", { code: "IQD" });
    await ensure(api, "ledger/account", "system_key", {
      code: "2100",
      name: "Payables",
      type: "liability",
      system_key: "ap",
      unit: iqd,
    });
    await ensure(api, "setup/number_series", "key", { key: "journal", prefix: "J-", next: 1, padding: 6 });
    const stamp = Date.now().toString(36);
    const maker = `E2E craftsman ${stamp}`;
    await ensure(api, "party/party", "code", { code: `WS-${stamp}`, name: maker, kind: "supplier" });

    await page.goto("/gold/workshop");
    await page.getByTestId("workshop-party").fill(maker);
    await page.getByTestId("workshop-party").press("Enter");
    await page.getByTestId("workshop-weight").fill("100");
    await page.getByTestId("workshop-post").click();
    const docs = page.getByTestId("workshop-history").getByRole("row").filter({ hasText: maker });
    await expect(docs).toHaveCount(1);

    await page.getByTestId("workshop-side").selectOption("receive");
    await page.getByTestId("workshop-weight").fill("90");
    await page.getByTestId("workshop-wage").fill("50000");
    await page.getByTestId("workshop-post").click();
    await expect(docs).toHaveCount(2);
    const shop = JSON.stringify(await cap(api, "sb_gold.workshop.list", {}));
    expect(shop).toContain(maker);
    expect(shop).toContain('"wage"');
  });

  test("loose stones are added and weighed in carats", async ({ page }) => {
    await goldBooks(page.request);
    const name = `E2E stone ${Date.now().toString(36)}`;
    await page.goto("/gold/stones");
    await page.getByTestId("stone-add").click();
    await page.getByTestId("stone-name").fill(name);
    await page.getByTestId("stone-sell").fill("90000");
    await page.getByTestId("stone-dialog").locator('button[type="submit"]').click();
    const row = page.getByTestId("stone-table").getByRole("row").filter({ hasText: name });
    await expect(row).toBeVisible();

    await page.getByTestId("stone-side").selectOption("opening");
    await page.getByTestId("stone-pick").fill(name);
    await page.getByTestId("stone-pick").press("Enter");
    await page.getByTestId("stone-carats").fill("2.5");
    await page.getByTestId("stone-post").click();
    const docs = page.getByTestId("stone-history").getByRole("row").filter({ hasText: name });
    await expect(docs).toHaveCount(1);
  });

  test("stones are set in a tagged piece and come back when it is taken apart", async ({ page }) => {
    const api = page.request;
    await goldBooks(api);
    const stamp = Date.now().toString(36);
    const name = `E2E gem ${stamp}`;
    const code = `J-${stamp}`;
    const kind = (await cap(api, "sb_gold.stone.save", { name, buy_minor: "1000", sell_minor: "2000" })) as {
      id: string;
    };
    await cap(api, "sb_gold.stone.move", { side: "opening", stone_id: kind.id, carats: "2" });
    await cap(api, "sb_gold.tag.intake", {
      rows: [
        {
          tag: code,
          name: "E2E ring",
          category: "",
          karat: 18,
          weight: "3",
          wage_mode: "fixed",
          wage_minor: "0",
          stone_minor: "0",
        },
      ],
    });

    await page.goto("/gold/tags");
    await page
      .getByRole("button", { name: new RegExp(`${code}$`) })
      .filter({ has: page.locator("svg.lucide-gem") })
      .click();
    const dialog = page.getByTestId("jewel-dialog");
    await dialog.getByTestId("jewel-stone").selectOption({ label: name });
    await dialog.getByTestId("jewel-carats").fill("0.5");
    await dialog.locator('button[type="submit"]').click();
    const row = page.getByTestId("tags-table").getByRole("row").filter({ hasText: code });
    await expect(row).toContainText(name);

    await row.locator("button:has(svg.lucide-gem)").click();
    await dialog.getByTestId("jewel-breakdown").click();
    await dialog.locator('button[type="submit"]').click();
    await expect(row.locator("button")).toHaveCount(0);
  });

  test("a plating kind is added to the list", async ({ page }) => {
    await goldBooks(page.request);
    const name = `E2E plating ${Date.now().toString(36)}`;
    await page.goto("/gold/plating");
    await page.getByTestId("plating-add").click();
    await page.getByTestId("plating-name").fill(name);
    await page.getByTestId("plating-sell").fill("5000");
    await page.getByTestId("plating-dialog").locator('button[type="submit"]').click();
    await expect(page.getByTestId("plating-table").getByRole("row").filter({ hasText: name })).toBeVisible();
  });

  test("coins are added, counted and sold by number", async ({ page }) => {
    const api = page.request;
    await goldBooks(api);
    // a sale on account posts to the core receivable
    const iqd = await ensure(api, "ledger/unit", "code", { code: "IQD" });
    await ensure(api, "ledger/account", "system_key", {
      code: "1200",
      name: "Receivables",
      type: "asset",
      system_key: "ar",
      unit: iqd,
    });
    await ensure(api, "setup/number_series", "key", {
      key: "journal",
      prefix: "J-",
      next: 1,
      padding: 6,
    });
    const stamp = Date.now().toString(36);
    const name = `E2E coin ${stamp}`;
    const buyer = `E2E coin buyer ${stamp}`;
    await ensure(api, "party/party", "code", {
      code: `CB-${stamp}`,
      name: buyer,
      kind: "customer",
    });

    await page.goto("/gold/coins");
    await page.getByTestId("coin-add").click();
    await page.getByTestId("coin-name").fill(name);
    await page.getByTestId("coin-weight").fill("8.133");
    await page.getByTestId("coin-sell").fill("600000");
    await page.getByTestId("coin-dialog").locator('button[type="submit"]').click();
    const row = page.getByTestId("coin-table").getByRole("row").filter({ hasText: name });
    await expect(row).toBeVisible();

    await page.getByTestId("coin-side").selectOption("opening");
    await page.getByTestId("coin-pick").fill(name);
    await page.getByTestId("coin-pick").press("Enter");
    await page.getByTestId("coin-count").fill("5");
    await page.getByTestId("coin-post").click();
    const docs = page.getByTestId("coin-history").getByRole("row").filter({ hasText: name });
    await expect(docs).toHaveCount(1);

    await page.getByTestId("coin-side").selectOption("sell");
    await page.getByTestId("coin-party").fill(buyer);
    await page.getByTestId("coin-party").press("Enter");
    await page.getByTestId("coin-count").fill("2");
    await page.getByTestId("coin-post").click();
    await expect(docs).toHaveCount(2);
    const coins = JSON.stringify(await cap(api, "sb_gold.coin.list", {}));
    expect(coins).toContain('"stock":3');
  });

  test("a pricing sheet prices a piece from its stones", async ({ page }) => {
    await goldBooks(page.request);
    const stamp = Date.now().toString(36);
    const item = `E2E price ${stamp}`;
    await page.goto("/gold/worksheet");
    await page.getByTestId("price-add").click();
    await page.getByTestId("price-name").fill(item);
    await page.getByTestId("price-sell").fill("100000");
    await page.getByTestId("price-dialog").locator('button[type="submit"]').click();
    await expect(page.getByTestId("price-table").getByRole("row").filter({ hasText: item })).toBeVisible();
    await page.getByTestId("sheet-new").click();
    await page.getByTestId("sheet-code").fill(`S-${stamp}`);
    await page.getByTestId("sheet-name").fill(`E2E ring ${stamp}`);
    await page.getByTestId("sheet-item-0").selectOption({ label: item });
    await page.getByTestId("sheet-qty-0").fill("0.5");
    await page.getByTestId("sheet-dialog").locator('button[type="submit"]').click();
    const row = page
      .getByTestId("sheet-table")
      .getByRole("row")
      .filter({ hasText: `S-${stamp}` });
    await row.getByRole("button").first().click();
    await expect(page.getByTestId("sheet-total_minor")).toContainText(/50|۵۰/);
  });

  test("a conversion account is cleared to zero", async ({ page }) => {
    await page.goto("/gold/conversion");
    await page.getByTestId("conversion-add").click();
    await page.getByTestId("conversion-account").fill("sample");
    await page.getByTestId("conversion-account").press("Enter");
    await page.getByTestId("conversion-weight").fill("2");
    await page.getByTestId("conversion-purity").fill("750");
    await page.getByTestId("conversion-dialog").locator('button[type="submit"]').click();
    const row = page.getByTestId("conversion-balances").getByRole("row").nth(1);
    await row.getByTestId("conversion-close").click();
    await expect(page.getByTestId("conversion-close")).toHaveCount(0);
  });

  test("a held item is registered with its photo and settled", async ({ page }) => {
    await goldBooks(page.request);
    const name = `E2E ring ${Date.now().toString(36)}`;
    await page.goto("/gold/custody");
    await page.getByTestId("custody-add").click();
    await page.getByTestId("custody-party").click();
    await page.keyboard.press("Enter");
    await page.getByTestId("custody-name").fill(name);
    await page.getByTestId("custody-weight").fill("4.25");
    await page.getByTestId("custody-dialog").locator('button[type="submit"]').click();
    const row = page.getByTestId("custody-table").getByRole("row").filter({ hasText: name });
    await row.getByTestId("custody-settle").click();
    await expect(row.getByTestId("custody-reopen")).toBeVisible();

    await row.getByRole("button").first().click();
    const png = await page.screenshot({ clip: { x: 0, y: 0, width: 32, height: 32 } });
    await page
      .getByTestId("custody-dialog")
      .locator('input[type="file"]')
      .first()
      .setInputFiles({ name: "ring.png", mimeType: "image/png", buffer: png });
    await expect(page.getByTestId("custody-dialog").locator("img")).toBeVisible();
  });
});
