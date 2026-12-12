import { beforeAll, describe, expect, it } from "vitest";
import { loggedInTransport } from "../live/fixture.ts";
import type { SotunTransport } from "./transport";

interface Money {
  unit: string;
  minor: string;
}

const company = {
  name: "Live Setup Co",
  legal_name: "Live Setup Company LLC",
  tax_id: "TX-1",
  phone: "07500000000",
  address: "Main street 1",
  city: "Erbil",
};
const profile = {
  preset: "krg",
  currency: "IQD",
  second_currency: "USD",
  calendar: "gregorian",
  weight_unit: "gram",
  mithqal_grams: "4.608",
  rounding_minor: "250",
  tax_rate_pct: "0",
};

describe("setup package, against a real sarbast-server", () => {
  let t: SotunTransport;

  const ok = async <T>(id: string, input: unknown): Promise<T> => {
    const r = await t.call(id, input as never);
    if (!r.ok) throw new Error(`${id} failed: ${r.error.code}`);
    return r.value as T;
  };
  const code = async (id: string, input: unknown) => {
    const r = await t.call(id, input as never);
    return r.ok ? "ok" : r.error.code;
  };

  beforeAll(async () => {
    t = await loggedInTransport();
  });

  it("finishes first-run setup and shows it in settings and the shell hello", async () => {
    expect(await ok("core.setup.complete", { company, profile, gold: false })).toMatchObject({ ok: true });
    const s = await ok<{
      company: typeof company;
      profile: typeof profile;
      numbering: { doc_type: string; prefix: string; next: string }[];
      users: unknown[];
      roles: { id: string }[];
      backup: { keep_days: number };
    }>("core.settings.get", {});
    expect(s.company).toMatchObject(company);
    expect(s.profile).toMatchObject({ preset: "krg", currency: "IQD", second_currency: "USD" });
    expect(s.numbering.map((n) => n.doc_type)).toEqual(
      expect.arrayContaining(["sale", "purchase", "receipt", "payment", "transfer", "journal"]),
    );
    expect(s.users.length).toBeGreaterThan(0);
    expect(s.roles.map((r) => r.id)).toContain("owner");

    const hello = await ok<{ company_name: string; sample_amount: Money }>("core.system.hello", {});
    expect(hello.company_name).toBe("Live Setup Co");
    expect(hello.sample_amount.unit).toBe("IQD");
  });

  it("saves one settings section at a time", async () => {
    expect(
      await ok("core.settings.save", { section: "backup", value: { last_backup: "", auto: true, keep_days: 7 } }),
    ).toMatchObject({ ok: true });
    const s = await ok<{ backup: { auto: boolean; keep_days: number } }>("core.settings.get", {});
    expect(s.backup).toMatchObject({ auto: true, keep_days: 7 });
    expect(await code("core.settings.save", { section: "backup", value: { auto: true, keep_days: 0 } })).toBe(
      "validation",
    );
    expect(await code("core.settings.save", { section: "user", value: {} })).toBe("validation");
  });

  it("answers the home desk and the dashboard in the contract's shape", async () => {
    const desk = await ok<{
      business_date: string;
      open_documents: string;
      sales_today: Money;
      cash_on_hand: Money;
      recent: unknown[];
      tasks: unknown[];
    }>("core.home.desk", {});
    expect(desk.business_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(desk.open_documents).toMatch(/^\d+$/);
    expect(desk.sales_today.unit).toBe("IQD");
    expect(Array.isArray(desk.recent) && Array.isArray(desk.tasks)).toBe(true);

    const dash = await ok<{
      revenue_month: Money;
      gross_margin_pct: string;
      sales_trend: { date: string; amount: Money }[];
      cash_flow: { month: string; inflow: Money; outflow: Money }[];
    }>("core.dashboard.get", {});
    expect(dash.revenue_month.minor).toMatch(/^-?\d+$/);
    expect(dash.sales_trend).toHaveLength(30);
    expect(dash.cash_flow.length).toBeGreaterThan(0);
  });

  it("lists the inbox and refuses unknown items", async () => {
    const items = await ok<{ id: string; status: string }[]>("core.inbox.list", {});
    expect(Array.isArray(items)).toBe(true);
    expect(await code("core.inbox.resolve", { id: "nope", decision: "done" })).toBe("not_found");
    expect(await code("core.inbox.resolve", { id: "nope", decision: "maybe" })).toBe("validation");
  });

  it("answers desk questions with a message key and a link", async () => {
    const sales = await ok<{ key: string; params: Record<string, string>; link: string | null }>("core.assistant.ask", {
      question: "How much did we sell today?",
    });
    expect(sales).toMatchObject({ key: "sales_today", link: "/sales" });
    expect(sales.params.amount).toMatch(/^-?\d+$/);
    expect(await ok("core.assistant.ask", { question: "موجودی صندوق؟" })).toMatchObject({ key: "cash" });
    expect(await ok("core.assistant.ask", { question: "hello there" })).toMatchObject({ key: "unknown", link: null });
  });
  it("keeps the master lists", async () => {
    const made = await ok<{ id: string }>("core.list.save", {
      kind: "bank",
      name: `Bank ${Date.now()}`,
      note: "Erbil",
    });
    await ok("core.list.save", { id: made.id, kind: "bank", name: `Bank renamed ${made.id}`, note: "" });
    const list = await ok<{ id: string; kind: string; name: string }[]>("core.list.list", {});
    expect(list.find((x) => x.id === made.id)).toMatchObject({ kind: "bank", name: `Bank renamed ${made.id}` });
    await ok("core.list.delete", { id: made.id });
    const after = await ok<{ id: string }[]>("core.list.list", {});
    expect(after.some((x) => x.id === made.id)).toBe(false);
  });

  it("records an expense by reason and reverses it", async () => {
    const accounts = await ok<{ id: string; balance: { unit: string } }[]>("core.money.accounts", {});
    const cash =
      accounts.find((a) => a.balance.unit === "IQD") ??
      (await ok<{ id: string }>("core.money.account_save", { kind: "cash", name: "Till", account_no: "" }));
    const reason = `Tea ${Date.now()}`;
    const done = await ok<{ id: string }>("core.expense.save", {
      kind: "expense",
      reason,
      account_id: cash.id,
      amount_minor: "12000",
    });
    const mine = async () =>
      (
        await ok<{ id: string; reason: string; status: string; base: { minor: string } }[]>("core.expense.list", {})
      ).find((x) => x.id === done.id);
    expect(await mine()).toMatchObject({ reason, status: "posted", base: { minor: "12000" } });
    await ok("core.journal.reverse", { entry_id: done.id, date: new Date().toISOString().slice(0, 10) });
    expect(await mine()).toMatchObject({ status: "reversed" });
  });

  it("keeps the making-charge rules", async () => {
    const rule = {
      code: `M${Date.now()}`,
      name: "Ring",
      basis: "per_gram",
      amount_minor: "5000",
      percent: "0",
      adjust_percent: "10",
      note: "",
    };
    const made = await ok<{ id: string }>("gold.making.save", rule);
    await ok("gold.making.save", { ...rule, id: made.id, name: "Bangle" });
    const list = await ok<{ id: string; name: string; amount_minor: string }[]>("gold.making.list", {});
    expect(list.find((x) => x.id === made.id)).toMatchObject({ name: "Bangle", amount_minor: "5000" });
    await ok("gold.making.delete", { id: made.id });
  });
});
