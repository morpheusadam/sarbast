import { errorEnvelope } from "@sarbast/client-core";
import { describe, expect, it } from "vitest";
import { MOCK_BACKEND_MARKER, MockTransport } from "./index";

const fixed = () => new Date(2026, 11, 2, 10, 0, 0);

describe("MockTransport", () => {
  it("answers core.system.hello with string-typed numbers", async () => {
    const r = await new MockTransport({ latencyMs: 0, now: fixed }).call("core.system.hello", {});
    expect(r).toMatchObject({
      ok: true,
      value: { business_date: "2026-12-02", open_documents: "12", server_version: MOCK_BACKEND_MARKER },
    });
  });
  it("injects configured failures", async () => {
    const failure = errorEnvelope("demo.down", "unavailable");
    const r = await new MockTransport({ latencyMs: 0, failures: { "core.system.hello": failure } }).call(
      "core.system.hello",
      {},
    );
    expect(r).toEqual({ ok: false, error: failure });
  });
  it("returns not_found for unknown capabilities", async () => {
    const r = await new MockTransport({ latencyMs: 0 }).call("nope.nothing", {});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.kind).toBe("not_found");
  });
});

describe("MockTransport fixtures", () => {
  const t = () => new MockTransport({ latencyMs: 0, now: fixed });
  it("keeps the trial balance balanced", async () => {
    const r = await t().call("core.report.run", { id: "trial_balance", from: "2026-01-01", to: "2026-12-02" });
    if (!r.ok) throw new Error(r.error.code);
    const totals = (r.value as { totals: { debit: { minor: string }; credit: { minor: string } } }).totals;
    expect(totals.debit.minor).toBe(totals.credit.minor);
  });
  it("saves a posted sale and moves the party balance", async () => {
    const mt = t();
    const parties = await mt.call("core.party.list", { kind: "customer" });
    const items = await mt.call("core.item.list", {});
    if (!parties.ok || !items.ok) throw new Error("fixtures");
    const party = (parties.value as { id: string; balance: { minor: string } }[])[0];
    const item = (items.value as { id: string }[])[0];
    if (!party || !item) throw new Error("fixtures");
    const saved = await mt.call("core.invoice.save", {
      kind: "sale",
      party_id: party.id,
      date: "2026-12-02",
      due_date: null,
      notes: "",
      post: true,
      lines: [{ item_id: item.id, qty: "2", unit_price_minor: "100000", discount_minor: "5000" }],
    });
    expect(saved.ok).toBe(true);
    const after = await mt.call("core.party.statement", { id: party.id });
    if (!after.ok) throw new Error(after.error.code);
    const balance = (after.value as { party: { balance: { minor: string } } }).party.balance.minor;
    expect(BigInt(balance) - BigInt(party.balance.minor)).toBe(195000n);
  });
  it("tells a sale in a document currency: base books, frozen rate, total in dollars", async () => {
    const mt = t();
    const parties = await mt.call("core.party.list", { kind: "customer" });
    const items = await mt.call("core.item.list", {});
    if (!parties.ok || !items.ok) throw new Error("fixtures");
    const party = (parties.value as { id: string }[])[0];
    const item = (items.value as { id: string }[])[0];
    if (!party || !item) throw new Error("fixtures");
    const lines = [{ item_id: item.id, qty: "1", unit_price_minor: "1310000", discount_minor: "0" }];
    const base = { kind: "sale", party_id: party.id, date: "2026-12-02", due_date: null, notes: "", post: true, lines };
    const saved = await mt.call("core.invoice.save", {
      ...base,
      doc_unit: "USD",
      rate: "1310",
      rate_source: "manual",
    } as never);
    if (!saved.ok) throw new Error(saved.error.code);
    const read = await mt.call("core.invoice.get", { id: (saved.value as { id: string }).id });
    if (!read.ok) throw new Error(read.error.code);
    const got = read.value as {
      total: { minor: string };
      doc_unit?: string;
      rate?: string;
      doc_total?: { unit: string; minor: string };
    };
    expect(got.total.minor).toBe("1310000");
    expect(got).toMatchObject({ doc_unit: "USD", rate: "1310", doc_total: { unit: "USD", minor: "100000" } });
    const bad = await mt.call("core.invoice.save", { ...base, doc_unit: "XXX" } as never);
    expect(bad.ok).toBe(false);
  });
  it("rejects an unbalanced journal with a field issue", async () => {
    const r = await t().call("core.journal.post", {
      date: "2026-12-02",
      memo: "x",
      lines: [
        { account_id: "a", debit_minor: "100", credit_minor: "0", memo: "" },
        { account_id: "b", debit_minor: "0", credit_minor: "90", memo: "" },
      ],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.issues[0]?.path).toBe("lines");
  });
  it("reverses a hand-made entry once and voids a receipt", async () => {
    const mt = t();
    const date = "2026-12-02";
    const posted = await mt.call("core.journal.post", {
      date,
      memo: "x",
      lines: [
        { account_id: "a", debit_minor: "100", credit_minor: "0", memo: "" },
        { account_id: "b", debit_minor: "0", credit_minor: "100", memo: "" },
      ],
    });
    if (!posted.ok) throw new Error(posted.error.code);
    const { id } = posted.value as { id: string };
    const detail = await mt.call("core.journal.get", { entry_id: id });
    expect(detail).toMatchObject({ ok: true, value: { id, state: "posted" } });
    expect((await mt.call("core.journal.get", { entry_id: "nope" })).ok).toBe(false);
    expect((await mt.call("core.journal.reverse", { entry_id: id, date, reason: "typo" })).ok).toBe(true);
    expect((await mt.call("core.journal.reverse", { entry_id: id, date })).ok).toBe(false);
    const list = await mt.call("core.document.list", {});
    if (!list.ok) throw new Error(list.error.code);
    const rows = list.value as { id: string; type: string; status: string; reversible?: boolean }[];
    expect(rows.find((r) => r.id === id)).toMatchObject({ status: "void", reversible: false });
    const receipt = rows.find((r) => r.type === "receipt" && r.status === "posted");
    expect((await mt.call("core.payment.void", { id: receipt?.id ?? "", date })).ok).toBe(true);
  });
  it("answers gold rates in IQD for every karat", async () => {
    const r = await t().call("gold.rate.today", {});
    if (!r.ok) throw new Error(r.error.code);
    const v = r.value as { karats: { karat: number; sell: { unit: string } }[] };
    expect(v.karats.map((k) => k.karat)).toEqual([24, 22, 21, 18]);
    expect(v.karats[0]?.sell.unit).toBe("IQD");
  });
  it("keeps the Tahesab profile fields of a party", async () => {
    const mt = t();
    const profile = {
      telegram_id: "@ali",
      father_name: "Karim",
      national_id: "123",
      spouse_name: "Sara",
      currency2: "USD",
      open_date: "2026-01-02",
      debt_limit_grams: "5",
      show_karat: "1",
    };
    const made = await mt.call("core.party.create", {
      name: "Profile Test",
      kind: "customer",
      phone: "",
      city: "",
      credit_limit_minor: null,
      tax_id: "",
      address: "",
      notes: "",
      profile,
    });
    if (!made.ok) throw new Error(made.error.code);
    const id = (made.value as { id: string }).id;
    const got = await mt.call("core.party.list", { all: true });
    if (!got.ok) throw new Error(got.error.code);
    const row = (got.value as { id: string; profile: Record<string, string> }[]).find((r) => r.id === id);
    expect(row?.profile).toMatchObject(profile);
  });
  it("turns a new supplier into a wholesaler on its first transaction", async () => {
    const mt = t();
    const made = await mt.call("core.party.create", {
      name: "Test Bonakdar",
      kind: "supplier",
      phone: "",
      city: "",
      credit_limit_minor: null,
      tax_id: "",
      address: "",
      notes: "",
    });
    if (!made.ok) throw new Error(made.error.code);
    const id = (made.value as { id: string }).id;
    const before = await mt.call("gold.wholesale.list", {});
    if (!before.ok) throw new Error(before.error.code);
    expect((before.value as { id: string }[]).some((w) => w.id === id)).toBe(false);
    const tx = await mt.call("gold.wholesale.tx", {
      party_id: id,
      direction: "issue",
      weight: "10",
      karat: 21,
      wage_minor: "5000",
      note: "",
    });
    expect(tx.ok).toBe(true);
    const after = await mt.call("gold.wholesale.list", {});
    if (!after.ok) throw new Error(after.error.code);
    expect((after.value as { id: string; gold_21: string }[]).find((w) => w.id === id)?.gold_21).toBe("10.000");
  });
  it("moves a balance between two parties and takes an expense on credit", async () => {
    const mt = t();
    const mk = async (name: string, kind: "customer" | "supplier") => {
      const r = await mt.call("core.party.create", {
        name,
        kind,
        phone: "",
        city: "",
        credit_limit_minor: null,
        tax_id: "",
        address: "",
        notes: "",
      });
      if (!r.ok) throw new Error(r.error.code);
      return (r.value as { id: string }).id;
    };
    const a = await mk("Transfer From", "customer");
    const b = await mk("Transfer To", "supplier");
    const same = await mt.call("core.party.transfer", {
      from_party_id: a,
      to_party_id: a,
      amount_minor: "1000",
      date: "2026-12-14",
    });
    expect(same.ok).toBe(false);
    const done = await mt.call("core.party.transfer", {
      from_party_id: a,
      to_party_id: b,
      amount_minor: "1000",
      date: "2026-12-14",
    });
    expect(done.ok).toBe(true);
    const credit = await mt.call("core.expense.save", {
      kind: "expense",
      reason: "Rent",
      party_id: b,
      amount_minor: "500",
      date: "2026-12-14",
      note: "",
    });
    expect(credit.ok).toBe(true);
  });
});

describe("MockTransport party role tags (exam rows 16 and 91)", () => {
  it("keeps role tags, filters by role and takes a lab contact in the assay flow", async () => {
    const t = new MockTransport({ latencyMs: 0, now: fixed });
    const made = await t.call("core.party.create", {
      name: "Aria Lab",
      kind: "supplier",
      phone: "",
      city: "",
      credit_limit_minor: null,
      tax_id: "",
      address: "",
      notes: "",
      roles: ["lab"],
    });
    expect(made).toMatchObject({ ok: true, value: { roles: ["lab"] } });
    const labs = await t.call("core.party.list", { kind: "all", role: "lab" });
    expect(labs).toMatchObject({ ok: true, value: [{ name: "Aria Lab" }] });
    const id = (labs as { value: { id: string }[] }).value[0]?.id ?? "";
    const customer = (await t.call("core.party.list", { kind: "customer" })) as { value: { id: string }[] };
    const got = await t.call("gold.assay.receive", {
      party_id: customer.value[0]?.id ?? "",
      weight: "10",
      claimed: "750",
      lab_party_id: id,
    });
    expect(got.ok).toBe(true);
    const rows = (await t.call("gold.assay.list", {})) as { value: { lab: string | null }[] };
    expect(rows.value[0]?.lab).toBe("Aria Lab");
  });
});

describe("MockTransport party-less assay receipt (exam rows 87, SB-51)", () => {
  it("accepts an assay receipt with no party", async () => {
    const t = new MockTransport({ latencyMs: 0, now: fixed });
    const got = await t.call("gold.assay.receive", { weight: "10", claimed: "750" });
    expect(got.ok).toBe(true);
    const rows = (await t.call("gold.assay.list", {})) as { value: { party: string | null }[] };
    expect(rows.value[0]?.party).toBeNull();
  });
});
describe("MockTransport tag identity card (Tahesab TKAR_PIC)", () => {
  it("keeps the base name, sale code, metal, base weight, gold percentages, printed price and base wage", async () => {
    const t = new MockTransport({ latencyMs: 0, now: fixed });
    const row = {
      name: "Ring",
      category: "ring",
      karat: 21,
      weight: "5.000",
      wage_mode: "fixed",
      wage_minor: "10000",
      stone_minor: "0",
      base_name: "Ring base",
      sale_code: "S-77",
      note: "gift box",
      metal: "platinum",
      base_weight: "4.500",
      gold_pct_sale: "2.500",
      gold_pct_base: "1.000",
      factor: "1.250",
      printed_price_minor: "900000",
      base_wage_minor: "7000",
    };
    const made = await t.call("gold.tag.intake", { rows: [row] } as never);
    expect(made.ok).toBe(true);
    type Listed = { value: Record<string, unknown>[] };
    const rows = (await t.call("gold.tag.list", {})) as unknown as Listed;
    const tag = rows.value.find((x) => x.sale_code === "S-77");
    expect(tag).toMatchObject({
      base_name: "Ring base",
      note: "gift box",
      metal: "platinum",
      base_weight: "4.500",
      gold_pct_sale: "2.500",
      gold_pct_base: "1.000",
      factor: "1.250",
      printed_price: { minor: "900000" },
      base_wage: { minor: "7000" },
    });
    const changed = await t.call("gold.tag.update", {
      id: tag?.id,
      name: "Ring",
      category: "ring",
      karat: 21,
      weight: "5.000",
      wage_mode: "fixed",
      wage_minor: "10000",
      stone_minor: "0",
      sale_code: "S-78",
      printed_price_minor: "950000",
      base_wage_minor: "8000",
    } as never);
    expect(changed.ok).toBe(true);
    const again = (await t.call("gold.tag.list", {})) as unknown as Listed;
    expect(again.value.find((x) => x.id === tag?.id)).toMatchObject({
      sale_code: "S-78",
      printed_price: { minor: "950000" },
      base_wage: { minor: "8000" },
    });
  });
  it("defaults a piece without the new fields to gold", async () => {
    const t = new MockTransport({ latencyMs: 0, now: fixed });
    await t.call("gold.tag.intake", {
      rows: [
        {
          name: "Chain",
          category: "chain",
          karat: 18,
          weight: "3.000",
          wage_mode: "fixed",
          wage_minor: "0",
          stone_minor: "0",
        },
      ],
    } as never);
    const rows = (await t.call("gold.tag.list", {})) as unknown as { value: Record<string, unknown>[] };
    expect(rows.value.find((x) => x.name === "Chain")).toMatchObject({ metal: "gold", printed_price: { minor: "0" } });
  });
});

describe("MockTransport master lists of the people forms", () => {
  type Row = { id: string; kind: string; name: string; note: string };
  const rowsOf = async (t: MockTransport, kind: string) =>
    ((await t.call("core.list.list", {})) as { value: Row[] }).value.filter((r) => r.kind === kind);

  it.each(["city", "section", "expense_reason", "expense_heading", "phonebook", "credit_pay"] as const)(
    "saves, updates and deletes a %s row",
    async (kind) => {
      const t = new MockTransport({ latencyMs: 0, now: fixed });
      const made = await t.call("core.list.save", { kind, name: "Alpha", note: "n1" });
      expect(made.ok).toBe(true);
      const [row] = await rowsOf(t, kind);
      expect(row).toMatchObject({ kind, name: "Alpha", note: "n1" });
      const again = await t.call("core.list.save", { id: row?.id, kind, name: "Alpha", note: "n2" });
      expect(again.ok).toBe(true);
      expect(await rowsOf(t, kind)).toMatchObject([{ id: row?.id, note: "n2" }]);
      expect((await t.call("core.list.delete", { id: row?.id ?? "" })).ok).toBe(true);
      expect(await rowsOf(t, kind)).toEqual([]);
    },
  );
});
