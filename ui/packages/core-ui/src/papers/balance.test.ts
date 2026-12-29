import { type Invoice, intStr } from "@sarbast/client-core";
import { describe, expect, it } from "vitest";
import { invoiceBalances } from "./balance";

const doc = (kind: Invoice["kind"], status: Invoice["status"]) => ({
  kind,
  status,
  total: { unit: "IRR", minor: intStr("1000") },
  paid: { unit: "IRR", minor: intStr("300") },
});

describe("balances on a printed invoice", () => {
  it("takes a posted sale out of today's balance for the previous one", () => {
    expect(invoiceBalances(doc("sale", "posted"), intStr("900"))).toEqual({ previous: "200", next: "900" });
  });
  it("adds a draft on top of today's balance", () => {
    expect(invoiceBalances(doc("sale", "draft"), intStr("200"))).toEqual({ previous: "200", next: "900" });
  });
  it("counts a purchase the other way and leaves a void document out", () => {
    expect(invoiceBalances(doc("purchase", "posted"), intStr("-700"))).toEqual({ previous: "0", next: "-700" });
    expect(invoiceBalances(doc("sale", "void"), intStr("5"))).toEqual({ previous: "5", next: "5" });
  });
});
