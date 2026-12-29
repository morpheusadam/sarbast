import { type APIRequestContext, type Browser, expect, type Page, test } from "@playwright/test";
import { newClient } from "./seed";

/**
 * A shop with a purchase behind it, then a seller and a storekeeper at work on the real server:
 * each opens the screens of their job and does it, no call of theirs is refused, and neither ever
 * reads the supplier or what the goods cost.
 */
test.describe.configure({ mode: "serial" });

const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const slug = `staff-${tag}`;
const SUPPLIER = "Zqsupplier";
const BUYER = "Zqbuyer";
const CUP = "Zqcup";
/** What a cup cost, as it could be written on a screen. No other figure of this shop contains it. */
const SECRET = new RegExp(`${SUPPLIER}|7[,٬]?919|۷[,٬]?۹۱۹`);
const mail = (who: string) => `${slug}-${who}@example.test`;
const password = `Pw-${tag}-staff`;
let owner: APIRequestContext;
let cup = "";
let buyer = "";

async function cap<T = { id: string }>(id: string, input: unknown): Promise<T> {
  const r = await owner.post(`/api/v1/t/${slug}/cap/${id}`, { data: input });
  expect(r.ok(), `${id}: ${await r.text()}`).toBe(true);
  return (await r.json()) as T;
}

type Staff = { page: Page; refused: string[] };

async function open(browser: Browser, baseURL: string, api: APIRequestContext): Promise<Staff> {
  const ctx = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 } });
  await ctx.addCookies((await api.storageState()).cookies);
  await ctx.addInitScript((s) => {
    localStorage.setItem("sarbast.sotun.workspace", s);
    localStorage.setItem("sarbast.locale", "fa");
  }, slug);
  const page = await ctx.newPage();
  // the dev server compiles a screen on its first visit
  page.setDefaultTimeout(40_000);
  page.setDefaultNavigationTimeout(120_000);
  const refused: string[] = [];
  page.on("response", (r) => {
    if (r.status() >= 400 && r.url().includes("/api/"))
      refused.push(`${r.status()} ${r.url().replace(/^.*\/api/, "")}`);
  });
  return { page, refused };
}

/** The screen has asked for everything it wants, and shows nothing of the owner's. */
async function settled({ page, refused }: Staff, where: string) {
  await page.waitForLoadState("networkidle");
  expect(refused, `refused on ${where}`).toEqual([]);
  await expect(page.locator("body"), where).not.toContainText(SECRET);
}

async function visit(staff: Staff, path: string) {
  await expect(async () => {
    await staff.page.goto(path);
    await staff.page.waitForLoadState("networkidle");
  }).toPass({ timeout: 120_000 });
  await expect(staff.page.locator("main")).toBeVisible();
  await settled(staff, path);
}

async function join(
  browser: Browser,
  baseURL: string,
  playwright: { request: { newContext: (o: object) => Promise<APIRequestContext> } },
  role: string,
) {
  const email = mail(role.replace("shop.", ""));
  const invite = await owner.post(`/api/v1/t/${slug}/invites`, { data: { email, roles: [role] } });
  expect(invite.ok(), await invite.text()).toBe(true);
  const { token } = (await invite.json()) as { token: string };
  const api = await playwright.request.newContext({ baseURL, extraHTTPHeaders: newClient() });
  const signup = await api.post("/api/v1/auth/signup", { data: { email, password, display_name: role } });
  expect(signup.ok(), await signup.text()).toBe(true);
  const accept = await api.post("/api/v1/invites/accept", { data: { token } });
  expect(accept.ok(), await accept.text()).toBe(true);
  const staff = await open(browser, baseURL, api);
  await api.dispose();
  return staff;
}

let seller: Staff;
let keeper: Staff;

test.beforeAll(async ({ browser, playwright, baseURL }) => {
  test.setTimeout(420_000);
  const url = baseURL ?? "";
  owner = await playwright.request.newContext({ baseURL, extraHTTPHeaders: newClient() });
  const signup = await owner.post("/api/v1/auth/signup", {
    data: { email: mail("owner"), password, display_name: "Shop Owner" },
  });
  expect(signup.ok(), await signup.text()).toBe(true);
  expect((await owner.post("/api/v1/tenants", { data: { slug, name: slug } })).ok()).toBe(true);

  const shop = await open(browser, url, owner);
  await expect(async () => {
    await shop.page.goto("/setup");
    await shop.page.getByTestId("setup-company").fill("Staff Test Shop");
  }).toPass({ timeout: 120_000 });
  await shop.page.getByTestId("setup-next").click();
  await shop.page.getByTestId("setup-next").click();
  await shop.page.getByTestId("setup-edition-inventory").click();
  await shop.page.getByTestId("setup-next").click();
  await shop.page.getByTestId("setup-open").click();
  await expect(shop.page).not.toHaveURL(/\/setup/);
  await shop.page.context().close();

  cup = (await cap("sb_stock.item.create", { name: CUP, cost_minor: "7919", price_minor: "9000", opening_qty: "5" }))
    .id;
  const supplier = (await cap("sb_party.party.create", { name: SUPPLIER, kind: "supplier" })).id;
  buyer = (await cap("sb_party.party.create", { name: BUYER, kind: "customer" })).id;
  await cap("sb_trade.invoice.save", {
    kind: "purchase",
    party_id: supplier,
    post: true,
    lines: [{ item_id: cup, qty: "2", unit_price_minor: "7919" }],
  });

  seller = await join(browser, url, playwright, "shop.seller");
  keeper = await join(browser, url, playwright, "shop.keeper");
});

test.afterEach(async ({ browserName }, info) => {
  if (info.status === info.expectedStatus) return;
  for (const [who, staff] of [
    ["seller", seller],
    ["keeper", keeper],
  ] as const)
    await staff?.page.screenshot({ path: `test-results/staff-failed-${who}-${browserName}.png` });
});

test.afterAll(async () => {
  await seller?.page.context().close();
  await keeper?.page.context().close();
  await owner.dispose();
});

test("a seller looks up goods and customers, sells and takes money in", async () => {
  test.setTimeout(420_000);
  const { page } = seller;
  await visit(seller, "/");
  await visit(seller, "/items");
  await expect(page.locator("main")).toContainText(CUP);
  await visit(seller, `/items/${cup}`);
  for (const tab of await page.getByRole("tab").all()) {
    await tab.click();
    await settled(seller, "item card tab");
  }

  await visit(seller, "/contacts");
  await page.getByTestId("contact-new").click();
  const contact = page.getByTestId("contact-dialog");
  await contact.getByTestId("contact-name").fill("Zqwalkin");
  await contact.getByTestId("contact-more").click();
  await settled(seller, "new customer");
  await contact.getByRole("button", { name: "ذخیره", exact: true }).click();
  await expect(contact).toHaveCount(0);
  await settled(seller, "new customer saved");

  await visit(seller, `/contacts/${buyer}`);
  for (const tab of await page.getByRole("tab").all()) {
    await tab.click();
    await settled(seller, "customer card tab");
  }

  await visit(seller, "/sales");
  await visit(seller, "/sales/new");
  await page.getByTestId("goods-search").fill(CUP);
  await page.keyboard.press("Enter");
  await page.getByTestId("line-0-qty").fill("1");
  await page.getByTestId("invoice-party").fill(BUYER);
  await page.locator('[role="option"]').filter({ hasText: BUYER }).first().click();
  await page.getByTestId("invoice-post").click();
  await expect(page).toHaveURL(/\/sales\/(?!new)[^/]+$/);
  await settled(seller, "posted sale");

  await visit(seller, "/money");
  await page.getByTestId("money-receive").click();
  const payment = page.getByTestId("payment-dialog");
  await settled(seller, "receipt dialog");
  // typed, so the row does not depend on who was used last
  await payment.getByTestId("payment-party").fill(BUYER);
  await page.locator('[role="option"]').filter({ hasText: BUYER }).first().click();
  await payment.getByTestId("payment-amount").fill("1000");
  await settled(seller, "receipt form");
  await page.keyboard.press("Control+s");
  await expect(payment).toHaveCount(0);
  await settled(seller, "receipt saved");

  await visit(seller, "/instalments");
  await visit(seller, "/settings");
});

test("a storekeeper adds an item and counts the shelves", async () => {
  test.setTimeout(420_000);
  const { page } = keeper;
  await visit(keeper, "/");
  await visit(keeper, "/items");
  await page.getByTestId("item-new").first().click();
  const panel = page.getByTestId("item-dialog");
  await panel.getByLabel("نام", { exact: false }).first().fill("Zqplate");
  await page.keyboard.press("Tab");
  await panel.getByLabel("قیمت فروش").fill("3000");
  await settled(keeper, "new item");
  await panel.getByRole("button", { name: "ذخیره" }).click();
  await expect(panel).toHaveCount(0);
  await settled(keeper, "new item saved");

  await visit(keeper, `/items/${cup}`);
  for (const tab of await page.getByRole("tab").all()) {
    await tab.click();
    await settled(keeper, "item card tab");
  }

  await visit(keeper, "/stock/count");
  // the books say 5 + 2 - 1 sold by the seller; one is missing from the shelf
  await page.getByLabel(new RegExp(CUP)).fill("5");
  await page.getByRole("button", { name: "ثبت کم‌وزیادها" }).click();
  const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  if (await confirm.count()) await confirm.locator("button").last().click();
  await expect(page.getByTestId("stockcount-history")).toBeVisible();
  await settled(keeper, "count saved");

  await visit(keeper, "/stock");
  await visit(keeper, "/stock/transfers");
  await visit(keeper, "/warehouses");
  await page.getByTestId("warehouse-list").getByRole("link").first().click();
  await settled(keeper, "warehouse goods");
  await visit(keeper, "/settings");
});
