import { expect, test } from "@playwright/test";

/** A new shop on the real server: one item sold at two prices comes back from the chosen line. */
test("a sale at two prices comes back line by line", async ({ page, request, baseURL }) => {
  test.setTimeout(240_000);
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const headers = { "x-sotun": "1" };
  const signup = await request.post("/api/v1/auth/signup", {
    headers,
    data: { email: `fb-${tag}@example.test`, password: `Pw-${tag}-fb`, display_name: "Shop Owner" },
  });
  expect(signup.ok()).toBe(true);
  const slug = `fb-${tag}`;
  expect((await request.post("/api/v1/tenants", { headers, data: { slug, name: slug } })).ok()).toBe(true);
  const setup = await request.post(`/api/v1/t/${slug}/cap/sb_setup.setup.complete`, {
    headers,
    data: {
      company: { name: slug, city: "Erbil" },
      profile: {
        preset: "krg",
        currency: "IQD",
        calendar: "gregorian",
        weight_unit: "gram",
        mithqal_grams: "4.608",
        rounding_minor: "250",
        tax_rate_pct: "0",
      },
      edition_profile: "inventory",
    },
  });
  expect(setup.ok()).toBe(true);
  await page.context().addCookies((await request.storageState()).cookies);
  await page.goto(baseURL ?? "/");
  await page.evaluate((s) => {
    localStorage.setItem("sarbast.sotun.workspace", s);
    localStorage.setItem("sarbast.locale", "fa");
  }, slug);

  const call = async (cap: string, data: unknown) => {
    const res = await request.post(`/api/v1/t/${slug}/cap/${cap}`, { headers, data });
    expect(res.ok(), `${cap}: ${await res.text()}`).toBe(true);
    return (await res.json()) as { id?: string; data?: { id: string } };
  };
  const idOf = (r: { id?: string; data?: { id: string } }) => r.data?.id ?? r.id;
  const item = idOf(
    await call("sb_stock.item.create", {
      name: "چای",
      price_minor: "120000",
      cost_minor: "90000",
      opening_qty: "10",
    }),
  );
  const customer = idOf(await call("sb_party.party.create", { name: "مشتری نمونه", kind: "customer" }));
  const sale = idOf(
    await call("sb_trade.invoice.save", {
      kind: "sale",
      party_id: customer,
      date: new Date().toISOString().slice(0, 10),
      post: true,
      lines: [
        { item_id: item, qty: "1", unit_price_minor: "120000" },
        { item_id: item, qty: "1", unit_price_minor: "50000" },
      ],
    }),
  );

  // the cheap line first: the money must be that line's, not the first line of the same item
  await page.goto(`/sales/${sale}`);
  await page.getByTestId("invoice-return").click();
  await expect(page.getByTestId("return-qty-1")).toHaveValue("1");
  await page.getByTestId("return-qty-0").fill("0");
  await page.getByTestId("return-confirm").click();
  await expect(page).not.toHaveURL(new RegExp(String(sale))); // on the return it made
  await expect(page.locator("main")).toContainText("۵۰٬۰۰۰");
  await expect(page.locator("main")).not.toContainText("۱۲۰٬۰۰۰");

  await page.goto(`/sales/${sale}`);
  await page.getByTestId("invoice-return").click();
  await expect(page.getByTestId("return-qty-0")).toHaveValue("1");
  await expect(page.getByTestId("return-qty-1")).toHaveCount(0);
  await page.getByTestId("return-confirm").click();
  await expect(page).not.toHaveURL(new RegExp(String(sale))); // on the return it made
  await expect(page.locator("main")).toContainText("۱۲۰٬۰۰۰");
});
