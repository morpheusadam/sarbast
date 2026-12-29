import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { newClient } from "./seed";

/** The quick ways in of a shop, on the real server: a sentence, a question, a bank message, the counter. */
const HEADERS = { ...newClient(), "content-type": "application/json" };

async function openShop(page: Page, api: APIRequestContext, baseURL: string | undefined, second = "") {
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const signup = await api.post("/api/v1/auth/signup", {
    headers: HEADERS,
    data: { email: `smart-${tag}@example.test`, password: `Pw-${tag}-smart`, display_name: "Shop Owner" },
  });
  expect(signup.ok(), await signup.text()).toBe(true);
  const slug = `smart-${tag}`;
  expect((await api.post("/api/v1/tenants", { headers: HEADERS, data: { slug, name: slug } })).ok()).toBe(true);
  const cap = async <T = { id: string }>(id: string, data: unknown): Promise<T> => {
    const r = await api.post(`/api/v1/t/${slug}/cap/${id}`, { headers: HEADERS, data });
    expect(r.ok(), `${id}: ${await r.text()}`).toBe(true);
    return (await r.json()) as T;
  };
  await cap("sb_setup.setup.complete", {
    company: { name: slug, city: "Tehran" },
    profile: {
      preset: "iran",
      currency: "IRT",
      second_currency: second,
      calendar: "jalali",
      weight_unit: "gram",
      mithqal_grams: "4.608",
      rounding_minor: "1",
      tax_rate_pct: "0",
    },
    edition_profile: "inventory",
  });
  await page.context().addCookies((await api.storageState()).cookies);
  await page.goto(baseURL ?? "/");
  await page.evaluate((s) => {
    localStorage.setItem("sarbast.sotun.workspace", s);
    localStorage.setItem("sarbast.locale", "fa");
  }, slug);
  return cap;
}

test("a shop records by sentence, bank message and counter, and asks in plain words", async ({
  page,
  request,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const cap = await openShop(page, request, baseURL);
  const pot = await cap("sb_stock.item.create", {
    name: "قابلمه",
    code: "P1",
    category: "",
    unit: "piece",
    price_minor: "500000",
    cost_minor: "400000",
    reorder_level: "0",
    barcode: "626000000001",
    opening_qty: "20",
  });
  const ahmadi = await cap("sb_party.party.create", { name: "احمدی", kind: "customer" });

  // one sentence fills the sale
  await page.goto("/smart");
  await page.getByTestId("smart-text").fill("۳ تا قابلمه به احمدی فروختم");
  await page.getByTestId("smart-go").click();
  await expect(page).toHaveURL(/\/sales\/new\?quick=/);
  await expect(page.getByTestId("line-0-qty")).toHaveValue(/3|۳/);
  await page.getByTestId("invoice-post").click();
  await expect(page).not.toHaveURL(/quick=/);

  // a bank message becomes a receipt after one tap
  await page.goto("/smart");
  await page.getByTestId("smart-text").fill("بانک ملت\nواریز:1,500,000\nمانده:9,000,000 ریال\n05/10/07-10:20");
  await page.getByTestId("smart-go").click();
  await expect(page.getByTestId("smart-money")).toBeVisible();

  // an expense by sentence is recorded
  await page.goto("/smart");
  await page.getByTestId("smart-text").fill("۵۰۰ هزار تومن اجاره دادم");
  await page.getByTestId("smart-go").click();
  await page.getByTestId("smart-record").click();
  await expect(page.getByTestId("smart-money")).toHaveCount(0);

  // the counter sells with the keyboard only
  await page.goto("/counter");
  await page.getByTestId("counter-search").fill("626000000001");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("counter-qty-0")).toBeVisible();
  await page.keyboard.press("F9");
  await expect(page.getByTestId("counter-qty-0")).toHaveCount(0);

  // the books answer in plain words
  await page.goto("/smart");
  await page.getByTestId("smart-text").fill("از قابلمه چند تا مونده؟");
  await page.getByTestId("smart-go").click();
  await expect(page.getByTestId("smart-answer")).toHaveAttribute("data-key", "item_stock");
  await expect(page.getByTestId("smart-answer")).toContainText("۱۶");

  // two identical sales in a day are worth a look, and can be dismissed
  for (let i = 0; i < 2; i += 1)
    await cap("sb_trade.invoice.save", {
      kind: "sale",
      party_id: ahmadi.id,
      post: true,
      lines: [{ item_id: pot.id, qty: "1", unit_price_minor: "500000" }],
    });
  const inbox = await cap<{ id: string }[]>("sb_setup.inbox.list", {});
  const odd = inbox.find((i) => i.id.startsWith("odd:double_invoice"));
  expect(odd).toBeTruthy();
  await page.goto("/inbox");
  await expect(page.getByText("دوبار وارد نشده", { exact: false }).first()).toBeVisible();
  await cap("sb_setup.inbox.resolve", { id: odd?.id, decision: "rejected" });
  const after = await cap<{ id: string; status?: string }[]>("sb_setup.inbox.list", {});
  expect(after.find((i) => i.id === odd?.id && i.status === "open")).toBeFalsy();
});

test("instalments, payment terminal and customer club work for a shop", async ({ page, request, baseURL }) => {
  test.setTimeout(240_000);
  const cap = await openShop(page, request, baseURL);
  const item = await cap("sb_stock.item.create", {
    name: "فرش",
    code: "F1",
    category: "",
    unit: "piece",
    price_minor: "3000000",
    cost_minor: "2000000",
    reorder_level: "0",
    barcode: "",
    opening_qty: "5",
  });
  const party = await cap("sb_party.party.create", { name: "رضایی", kind: "customer" });
  const sale = await cap("sb_trade.invoice.save", {
    kind: "sale",
    party_id: party.id,
    post: true,
    lines: [{ item_id: item.id, qty: "1", unit_price_minor: "3000000" }],
  });
  await cap("sb_money.instalment.create", { invoice_id: sale.id, count: 3 });
  await page.goto("/instalments");
  await expect(page.getByText("رضایی").first()).toBeVisible();

  const tills = await cap<{ id: string; kind: string }[]>("sb_money.account.list", {});
  const provider = await cap("sb_money.paylink.provider_save", {
    code: "desk",
    label: "کارت‌خوان فروشگاه",
    kind: "pos",
    adapter: "manual",
    cash_account_id: tills.find((a) => a.kind === "cash")?.id,
  });
  await cap("sb_money.paylink.start", { provider_id: provider.id, party_id: party.id, amount_minor: "1000000" });
  await page.goto("/pos");
  // the started payment waits there to be confirmed
  await expect(page.getByTestId("paylink-pending")).toBeVisible();

  await cap("sb_party.club.add_points", { id: party.id, points: 10 });
  await page.goto("/club");
  await expect(page.getByText("رضایی").first()).toBeVisible();
});

test("foreign prices and boxes, a taxed past sale and a half-failed import keep the books right", async ({
  page,
  request,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const cap = await openShop(page, request, baseURL, "USD");
  const goods = { category: "", unit: "piece", reorder_level: "0", opening_qty: "10" };
  await cap("sb_money.rate.set", { code: "USD", rate: "60000" });
  await cap("sb_stock.item.create", {
    ...goods,
    name: "ترازو",
    code: "U1",
    barcode: "626000000002",
    price_minor: "1000",
    price_unit: "USD",
    cost_minor: "800",
    cost_unit: "USD",
  });
  await cap("sb_stock.item.create", {
    ...goods,
    name: "سماور",
    code: "S1",
    price_minor: "100000",
    cost_minor: "90000",
    tax_rate: "10",
  });

  // ten dollars are sold as their worth in home money, never as a thousand toman
  await page.goto("/counter");
  await page.getByTestId("counter-search").fill("626000000002");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("counter-total")).toContainText("۶۰۰٬۰۰۰");
  await page.keyboard.press("F9");
  await expect(page.getByTestId("counter-qty-0")).toHaveCount(0);

  // a past sale with no customer is paid in full, tax included
  await page.goto("/shop-import");
  await page.getByTestId("shop-import-sales").click();
  await page.getByTestId("shop-import-text").fill("\t\tسماور\t1\t100000");
  await page.getByTestId("shop-import-run").click();
  await expect(page.getByTestId("shop-import-text")).toHaveValue("");
  const sales = await cap<{ rows: { total: { minor: string } }[] }>("sb_trade.invoice.page", {
    kind: "sale",
    status: "posted",
  });
  expect(sales.rows.map((r) => r.total.minor).sort()).toEqual(["110000", "600000"]);

  // the second goods row repeats a code: the first is saved and leaves the box, the second stays
  await page.getByTestId("shop-import-goods").click();
  await page.getByTestId("shop-import-text").fill("قوری\tK1\t\t\t50000\t40000\t1\nکتری\tK1\t\t\t60000\t50000\t1");
  await page.getByTestId("shop-import-run").click();
  await expect(page.getByTestId("shop-import-text")).toHaveValue(/^کتری\tK1/);

  // the only bank now holds dollars: an expense said "by card" must not be booked as dollars
  const accounts = () => cap<{ id: string; kind: string; balance: { unit: string } }[]>("sb_money.account.list", {});
  for (const a of (await accounts()).filter((x) => x.kind === "bank"))
    await cap("sb_money.account.save", { id: a.id, name: `old ${a.id.slice(-6)}`, active: false });
  await cap("sb_money.account.save", { name: "حساب دلاری", kind: "bank", unit: "USD" });
  await page.goto("/smart");
  await page.getByTestId("smart-text").fill("۵۰۰ هزار تومن با کارت اجاره دادم");
  await page.getByTestId("smart-go").click();
  await page.getByTestId("smart-record").click();
  await expect(page.getByTestId("smart-money")).toHaveCount(0);
  const dollars = (await accounts()).find((a) => a.balance.unit === "USD");
  expect(dollars?.balance).toMatchObject({ unit: "USD", minor: "0" });
});
