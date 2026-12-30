import { expect, type Page } from "@playwright/test";
import { isPriceHost } from "../market-routes";
import { newClient } from "./seed";

/** Everything wrong seen since the last look, each said once with the page it happened on. */
export function watch(page: Page) {
  const found = new Set<string>();
  let where = "start";
  page.on("pageerror", (e) => found.add(`${where}: crash: ${e.message}`));
  page.on("console", (m) => {
    // the public price and time services are blocked here, and the app lives without them
    const outside = isPriceHost(m.location().url);
    if (m.type() === "error" && !outside) found.add(`${where}: console: ${m.text().slice(0, 300)} ${m.location().url}`);
  });
  page.on("response", async (r) => {
    if (r.status() < 400 || !r.url().includes("/api/")) return;
    const path = new URL(r.url()).pathname.replace(/\/t\/[^/]+/, "");
    found.add(`${where}: HTTP ${r.status()} ${path} ${(await r.text().catch(() => "")).slice(0, 200)}`);
  });
  const pending = new Set<object>();
  page.on("request", (r) => {
    if (r.url().includes("/api/")) pending.add(r);
  });
  page.on("requestfinished", (r) => pending.delete(r));
  page.on("requestfailed", (r) => pending.delete(r));
  return {
    found,
    at: (name: string) => {
      where = name;
    },
    /** Waits for the page to settle, then looks for an error box or an error page. */
    async settle() {
      await page
        .locator("main h1, main h2")
        .first()
        .waitFor({ timeout: 30_000 })
        .catch(() => {});
      // quiet for a moment: the calls of this page have been answered
      for (let quiet = 0, n = 0; quiet < 3 && n < 100; n++) {
        await page.waitForTimeout(100);
        quiet = pending.size === 0 ? quiet + 1 : 0;
      }
      await expect(page.locator('main [aria-busy="true"]'))
        .toHaveCount(0, { timeout: 15_000 })
        .catch(() => found.add(`${where}: still loading`));
      // the old-backup box is a reminder to a new company, not a failure
      const boxes = page.locator('main [role="alert"]:visible:not([data-testid="backup-old"])');
      for (const box of await boxes.allInnerTexts())
        found.add(`${where}: error box: ${box.replace(/\s+/g, " ").slice(0, 200)}`);
      if (!(await page.locator("main h1, main h2").count())) found.add(`${where}: no heading`);
    },
  };
}

/** Moves inside the running app, as a click on a link does; the first page is a real load. */
export async function open(page: Page, seen: ReturnType<typeof watch>, path: string) {
  seen.at(path);
  if (page.url() === "about:blank") await page.goto(path);
  else
    await page.evaluate((to) => {
      history.pushState({}, "", to);
      dispatchEvent(new PopStateEvent("popstate"));
    }, path);
  await seen.settle();
}

export async function company(page: Page, edition: Record<string, unknown>, name: string) {
  const headers = newClient();
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const api = page.context().request;
  const signup = await api.post("/api/v1/auth/signup", {
    headers,
    data: { email: `${name}-${tag}@example.test`, password: `Pw-${tag}-pages`, display_name: "Owner" },
  });
  expect(signup.ok(), await signup.text()).toBe(true);
  const slug = `${name}-${tag}`;
  expect((await api.post("/api/v1/tenants", { headers, data: { slug, name: slug } })).ok()).toBe(true);
  const setup = await api.post(`/api/v1/t/${slug}/cap/sb_setup.setup.complete`, {
    headers,
    data: {
      company: { name: slug, city: "Erbil" },
      profile: { preset: "krg", currency: "IQD", second_currency: "USD", calendar: "gregorian", rounding_minor: "250" },
      ...edition,
    },
  });
  expect(setup.ok(), await setup.text()).toBe(true);
  await page.addInitScript((s) => {
    // the sample shop switches the company itself, so only a first visit names one
    if (!localStorage.getItem("sarbast.sotun.workspace")) localStorage.setItem("sarbast.sotun.workspace", s);
    localStorage.setItem("sarbast.locale", "en");
  }, slug);
}
