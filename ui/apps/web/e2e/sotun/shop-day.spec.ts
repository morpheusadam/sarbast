import { expect, type Locator, type Page, test } from "@playwright/test";
import { pick } from "../helpers";

/**
 * A shopkeeper's whole day on the real server, in Persian, through the screens only.
 * Every figure below is worked out by hand (Toman), never copied from the program.
 */
test.describe.configure({ mode: "serial" });

const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const slug = `day-${tag}`;
const fa = (n: number) => new Intl.NumberFormat("fa-IR").format(n);
let page: Page;
let cashSale = "";
let creditSale = "";
let chequeSale = "";

test.beforeAll(async ({ browser, playwright, baseURL }) => {
  test.setTimeout(180_000);
  const request = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { "x-sotun": "1" } });
  const signup = await request.post("/api/v1/auth/signup", {
    data: { email: `${slug}@example.test`, password: `Pw-${tag}-day`, display_name: "Shop Owner" },
  });
  expect(signup.ok()).toBe(true);
  expect((await request.post("/api/v1/tenants", { data: { slug, name: slug } })).ok()).toBe(true);
  page = await browser.newPage({ baseURL, viewport: { width: 1280, height: 800 } });
  // the dev server compiles a screen on its first visit
  page.setDefaultTimeout(40_000);
  page.setDefaultNavigationTimeout(120_000);
  // a refused command says why in the log, not only in a toast that is gone
  page.on("response", async (r) => {
    if (r.status() >= 400)
      console.log("refused", r.url().replace(/^.*\/api/, ""), r.status(), await r.text().catch(() => ""));
  });
  await page.context().addCookies((await request.storageState()).cookies);
  await request.dispose();
  await page.goto("/");
  await page.evaluate((s) => {
    localStorage.setItem("sarbast.sotun.workspace", s);
    localStorage.setItem("sarbast.locale", "fa");
  }, slug);
});

test.afterEach(async ({ browserName }, info) => {
  if (info.status !== info.expectedStatus)
    await page.screenshot({ path: `test-results/day-failed-${browserName}.png` });
});

test.afterAll(async () => {
  await page.close();
});

const saved = async (dialog: Locator) => expect(dialog).toHaveCount(0);

async function newItem(name: string, sale: number, buy: number, stock: number | null) {
  await page.goto("/items");
  await page.getByTestId("item-new").first().click();
  const panel = page.getByTestId("item-dialog");
  await panel.getByLabel("نام", { exact: false }).first().fill(name);
  await page.keyboard.press("Tab");
  if (stock === null) await panel.getByRole("checkbox", { name: "خدمت است، کالا نیست" }).check();
  await panel.getByLabel("قیمت فروش").fill(String(sale));
  if (stock !== null) {
    await panel.getByLabel("قیمت خرید").fill(String(buy));
    await panel.getByLabel("موجودی فعلی").fill(String(stock));
  }
  await panel.getByRole("button", { name: "ذخیره" }).click();
  await saved(panel);
}

async function newPerson(name: string, kind: "مشتری" | "تأمین‌کننده", phone: string) {
  await page.goto("/contacts");
  await page.getByTestId("contact-new").click();
  const dialog = page.getByTestId("contact-dialog");
  await dialog.getByTestId("contact-name").fill(name);
  if (kind !== "مشتری") await dialog.getByLabel("نوع", { exact: true }).selectOption({ label: kind });
  await dialog.getByLabel("تلفن", { exact: true }).fill(phone);
  await dialog.getByRole("button", { name: "ذخیره", exact: true }).click();
  await saved(dialog);
}

async function addLine(n: number, name: string, qty: number, price?: number) {
  await page.getByTestId("goods-search").fill(name);
  await page.keyboard.press("Enter");
  await page.getByTestId(`line-${n}-qty`).fill(String(qty));
  if (price !== undefined) await page.getByTestId(`line-${n}-price`).fill(String(price));
}

async function choose(party: string, field = page.getByTestId("invoice-party")) {
  await field.fill(party);
  await page.locator('[role="option"]').filter({ hasText: party }).first().click();
}

/**
 * The dev server may reload a page, or leave it on the splash, while it first builds a screen: open it
 * until the screen itself is there.
 */
async function visit(path: string) {
  await expect(async () => {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await expect(page.locator("main").or(page.getByTestId("setup-company")).first()).toBeVisible({ timeout: 15_000 });
  }).toPass({ timeout: 120_000 });
}

async function record(path: string) {
  await page.getByTestId("invoice-post").click();
  await expect(page).toHaveURL(new RegExp(`/${path}/(?!new)[^/]+$`));
}

test("first day: the shop, its money, its goods and its people", async () => {
  test.setTimeout(420_000);
  await page.goto("/setup");
  await page.getByTestId("setup-company").fill("فروشگاه نمونه");
  await page.getByTestId("setup-next").click();
  await pick(page.getByTestId("setup-preset"), "ایران");
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-edition-inventory").click();
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-open").click();
  await expect(page).not.toHaveURL(/setup/);
  // this shop charges no tax (the Iran preset would add it to every document), as the figures below assume
  const settings = `/api/v1/t/${slug}/cap/sb_setup.settings.`;
  const headers = { "x-sotun": "1" };
  const now = await (await page.request.post(`${settings}get`, { headers, data: {} })).json();
  const taxOff = await page.request.post(`${settings}save`, {
    headers,
    data: { section: "profile", value: { ...now.profile, tax_rate_pct: "0" } },
  });
  expect(taxOff.ok(), await taxOff.text()).toBe(true);
  // the dev server builds a screen on its first visit and may reload the page then: visit each one once
  for (const path of [
    "/opening",
    "/items",
    "/contacts",
    "/money",
    "/purchases/new",
    "/sales/new",
    "/expenses",
    "/stock/count",
  ])
    await visit(path);

  // money at the start: 5,000,000 in the drawer, 10,000,000 in the bank
  await visit("/opening");
  const drawer = page.getByTestId("shop-opening-box").first();
  await drawer.getByTestId("shop-opening-amount").fill("5000000");
  await drawer.getByTestId("shop-opening-save").click();
  await expect(drawer.getByTestId("shop-opening-now")).toContainText(fa(5_000_000));
  await page.goto("/money");
  await page.getByTestId("money-account-add").click();
  const account = page.getByTestId("cash-account-form");
  await account.getByTestId("cash-account-name").fill("بانک ملت");
  await account.getByLabel("نوع", { exact: true }).selectOption({ label: "حساب بانکی" });
  await account.getByTestId("cash-account-opening").fill("10000000");
  await account.getByRole("button", { name: "ذخیره" }).click();
  await saved(account);

  // stock at the start: 20 × 100,000 tea + 40 × 50,000 sugar = 4,000,000
  await newItem("چای", 150_000, 100_000, 20);
  await newItem("قند", 80_000, 50_000, 40);
  await newItem("ارسال با پیک", 60_000, 0, null);
  await newPerson("پخش البرز", "تأمین‌کننده", "09350000009");
  await newPerson("مریم رضایی", "مشتری", "09350000001");
  await newPerson("حسن کریمی", "مشتری", "09350000002");
});

test("buying on credit, with the carriage", async () => {
  test.setTimeout(180_000);
  // 20 tea at 110,000 = 2,200,000 + carriage 200,000 = 2,400,000 owed to the supplier.
  // Average tea cost: (2,000,000 + 2,400,000) / 40 = 110,000.
  await visit("/purchases/new");
  await addLine(0, "چای", 20, 110_000);
  await choose("پخش البرز");
  await page.getByTestId("invoice-extra-add").click();
  await page.getByTestId("invoice-extra-amount").fill("200000");
  await page.getByTestId("settle-none").click();
  await record("purchases");
  await expect(page.locator("main")).toContainText(fa(2_400_000));
});

test("selling: cash, on credit with a discount and a card, by cheque, and in dollars", async () => {
  test.setTimeout(240_000);
  // a) cash to a passer-by: 2 tea × 150,000 = 300,000; cost 2 × 110,000 = 220,000
  await visit("/sales/new");
  await addLine(0, "چای", 2);
  await record("sales");
  cashSale = page.url();

  // b) to Maryam: 5 tea = 750,000 + 10 sugar = 800,000, minus 50,000 = 1,500,000.
  // 500,000 by card into the bank, 1,000,000 owed; cost 550,000 + 500,000 = 1,050,000
  await visit("/sales/new");
  await addLine(0, "چای", 5);
  await addLine(1, "قند", 10);
  await choose("مریم رضایی");
  await page.getByTestId("invoice-discount").fill("50000");
  await page.getByTestId("settle-part").click();
  await page.getByTestId("tender-0-card").click();
  await page.getByTestId("tender-0-amount").fill("500000");
  await record("sales");
  creditSale = page.url();

  // c) to Hasan by cheque: 4 tea = 600,000; cost 440,000
  await visit("/sales/new");
  await addLine(0, "چای", 4);
  await choose("حسن کریمی");
  await page.getByTestId("tender-0-cheque").click();
  await page.getByTestId("tender-0-reference").fill("100200");
  await record("sales");
  chequeSale = page.url();

  // d) to Hasan in dollars, on credit: 10 sugar × $1 = $10 at 100,000 = 1,000,000; cost 500,000
  await visit("/sales/new");
  await choose("حسن کریمی");
  await page.getByTestId("currency-chip").first().selectOption("USD");
  await page.getByTestId("fx-rate").first().fill("100000");
  await addLine(0, "قند", 10, 1);
  await page.getByTestId("settle-none").click();
  await record("sales");
});

test("money in and out: a receipt, a payment, the rent, cash to the bank", async () => {
  test.setTimeout(240_000);
  const dialog = page.getByTestId("payment-dialog");
  // Maryam pays 400,000 in cash: she still owes 600,000
  await visit("/money");
  await page.getByTestId("money-receive").click();
  await choose("مریم رضایی", dialog.getByTestId("payment-party"));
  await dialog.getByTestId("payment-amount").fill("400000");
  await page.keyboard.press("Control+s");
  await saved(dialog);
  // the supplier gets 1,000,000: 1,400,000 still owed
  await page.getByTestId("money-pay").click();
  await choose("پخش البرز", dialog.getByTestId("payment-party"));
  await dialog.getByTestId("payment-amount").fill("1000000");
  await page.keyboard.press("Control+s");
  await saved(dialog);
  // rent 300,000 from the drawer
  await visit("/expenses");
  await page.getByTestId("shop-expense-new").click();
  const expense = page.getByTestId("shop-expense-form");
  // Save does nothing until the boxes to pay from have loaded
  await expect(expense.getByLabel("Paid from").locator("option").first()).toBeAttached();
  await expense.getByTestId("expense-common-rent").click();
  await expense.getByTestId("expense-amount").fill("300000");
  await expense.locator('button[type="submit"]').click();
  await expect(page.getByTestId("expense-detail")).toContainText(fa(300_000));
  // 1,000,000 from the drawer to the bank
  await visit("/money");
  await page.getByTestId("money-transfer").click();
  const transfer = page.getByTestId("transfer-form");
  await transfer.getByTestId("transfer-amount").fill("1000000");
  await transfer.locator('button[type="submit"]').click();
  await saved(transfer);
  // the owner takes 100,000 home by mistake and takes it back: no figure moves
  await page.getByTestId("money-owner").click();
  const owner = page.getByTestId("owner-money");
  await owner.getByTestId("shop-opening-amount").fill("100000");
  await owner.locator('button[type="submit"]').click();
  await saved(owner);
  await page.getByTestId("money-owner").click();
  const taken = owner.getByTestId("money-entry").filter({ hasText: "برداشت صاحب مغازه" });
  await taken.getByTestId("money-entry-undo").click();
  await taken.getByTestId("money-entry-undo").click();
  await expect(taken).toContainText("برگشته");
  await page.keyboard.press("Escape");
});

test("a return, a corrected invoice, and the cheque passes", async () => {
  test.setTimeout(240_000);
  // one tea comes back from the cash sale: 150,000 given back, 110,000 of goods back on the shelf
  await page.goto(cashSale);
  await page.getByTestId("invoice-return").click();
  await page.getByTestId("return-qty-0").fill("1");
  await page.getByTestId("return-confirm").click();
  await expect(page.getByTestId("return-confirm")).toHaveCount(0);

  // Maryam takes 12 sugar, not 10: 750,000 + 960,000 - 50,000 = 1,660,000; cost 1,150,000
  await page.goto(creditSale);
  await page.getByTestId("invoice-edit").click();
  await page.getByTestId("line-1-qty").fill("12");
  await record("sales");
  await expect(page.locator("main")).toContainText(fa(1_660_000));

  await page.goto(chequeSale);
  await page.getByTestId("cheque-clear").click();
  await expect(page.getByTestId("cheque-clear")).toHaveCount(0);
});

test("counting the shelves with one tea missing, and closing the day", async () => {
  test.setTimeout(240_000);
  // tea on the shelf by the books: 20 + 20 - 2 - 5 - 4 + 1 = 30; sugar: 40 - 12 - 10 = 18
  await visit("/stock/count");
  await page.getByLabel(/چای/).fill("29");
  await page.getByLabel(/قند/).fill("18");
  await page.getByRole("button", { name: "ثبت کم‌وزیادها" }).click();
  const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  if (await confirm.count()) await confirm.locator("button").last().click();
  await expect(page.getByTestId("stockcount-history")).toBeVisible();

  // the drawer: 5,000,000 + 300,000 + 400,000 - 1,000,000 - 300,000 - 1,000,000 - 150,000 = 3,250,000
  await visit("/cash-count");
  const box = page.getByTestId("cash-box").first();
  await box.getByTestId("cashcount-total").fill("3250000");
  await expect(box.getByTestId("cashcount-diff")).toContainText("درست");
  await box.getByTestId("cashcount-save").click();
  await expect(box.getByTestId("cash-last")).toContainText(fa(3_250_000));
});

test("the home page, the reports and the books say the same figures", async () => {
  test.setTimeout(240_000);
  // sales: 300,000 - 150,000 + 1,660,000 + 600,000 + 1,000,000 = 3,410,000
  // cost: tea 10 × 110,000 + sugar 22 × 50,000 = 2,200,000; gross profit 1,210,000
  // drawer 3,250,000 + bank (10,000,000 + 500,000 + 1,000,000 + 600,000 = 12,100,000) = 15,350,000
  // goods: tea 29 × 110,000 = 3,190,000 + sugar 18 × 50,000 = 900,000 = 4,090,000
  // customers owe: Maryam 1,660,000 - 500,000 - 400,000 = 760,000, Hasan $10
  // owed to the supplier: 2,400,000 - 1,000,000 = 1,400,000
  await visit("/");
  await expect(page.getByTestId("tile-sales")).toContainText(fa(3_410_000));
  await expect(page.getByTestId("tile-cash")).toContainText(fa(15_350_000));
  await expect(page.getByTestId("tile-profit")).toContainText(fa(1_210_000));
  // the home page lists only debts that are past due; what was lent today is not late yet
  await expect(page.getByTestId("today-debts")).toHaveCount(0);

  await visit("/reports/sales_daily");
  await expect(page.getByTestId("report-table")).toContainText(fa(3_410_000));
  await visit("/reports/profit_loss");
  // after the rent and the missing tea: 1,210,000 - 300,000 - 110,000 = 800,000
  await expect(page.getByTestId("report-table")).toContainText(fa(800_000));
  await visit("/reports/stock_valuation");
  await expect(page.getByTestId("report-table")).toContainText(fa(4_090_000));
  await visit("/reports/bank_accounts");
  await expect(page.getByTestId("report-table")).toContainText(fa(12_100_000));
  await visit("/contacts/debts");
  await expect(page.locator("main")).toContainText(fa(760_000));
  await expect(page.locator("main")).toContainText(fa(1_400_000));

  await visit("/contacts");
  await page.getByRole("link", { name: "مریم رضایی" }).first().click();
  await expect(page.getByTestId("statement-closing")).toContainText(fa(760_000));
  await expect(page.getByTestId("statement-share")).toBeVisible();

  // the books balance in each currency by itself: every entry of the day, added up per unit, is zero
  const read = async <T>(id: string, data: object) => {
    const r = await page.request.post(`/api/v1/t/${slug}/cap/${id}`, { headers: { "x-sotun": "1" }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return (await r.json()) as T;
  };
  type Money = { minor: string; unit: string };
  const net = new Map<string, bigint>();
  for (const doc of await read<{ entry_id: string | null }[]>("sb_ledger.document.list", {})) {
    if (!doc.entry_id) continue;
    const entry = await read<{ lines: { debit: Money; credit: Money }[] }>("sb_ledger.journal.get", {
      entry_id: doc.entry_id,
    });
    for (const l of entry.lines)
      net.set(l.debit.unit, (net.get(l.debit.unit) ?? 0n) + BigInt(l.debit.minor) - BigInt(l.credit.minor));
  }
  expect([...net.keys()].sort()).toContain("USD");
  expect([...net].filter(([, sum]) => sum !== 0n)).toEqual([]);
});
