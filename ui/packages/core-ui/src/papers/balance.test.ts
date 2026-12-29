import { type Invoice, intStr } from "@sarbast/client-core";
import { describe, expect, it } from "vitest";
import { invoiceBalances, owedAmounts } from "./balance";

const irr = (minor: string) => ({ unit: "IRR", minor: intStr(minor) });
const usd = (minor: string) => ({ unit: "USD", minor: intStr(minor) });
const doc = (kind: Invoice["kind"], previous: string | null) => ({
  kind,
  total: irr("1000"),
  paid: irr("300"),
  buyer: { phone: "", address: "", city: "", previous: previous === null ? null : irr(previous) },
});

describe("balances on a printed invoice", () => {
  it("adds what is open on a sale to what was owed before it", () => {
    expect(invoiceBalances(doc("sale", "200"))).toEqual({ previous: "200", next: "900" });
  });
  it("counts a purchase the other way", () => {
    expect(invoiceBalances(doc("purchase", "0"))).toEqual({ previous: "0", next: "-700" });
  });
  it("says nothing without a balance", () => {
    expect(invoiceBalances(doc("sale", null))).toBeNull();
  });
  it("speaks the currency the debt is owed in", () => {
    const owed = {
      ...doc("sale", "0"),
      total: irr("65000"),
      paid: irr("26000"),
      owed_unit: "USD",
      doc_total: usd("5000"),
      paid_doc: usd("2000"),
      buyer: { phone: "", address: "", city: "", previous: usd("100") },
    };
    expect(owedAmounts(owed)).toEqual({ total: usd("5000"), paid: usd("2000") });
    expect(invoiceBalances(owed)).toEqual({ previous: "100", next: "3100" });
  });
});
