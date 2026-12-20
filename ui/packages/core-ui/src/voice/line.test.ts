import { describe, expect, it } from "vitest";
import { invoiceLineFill, lineAmountMinor, matchItems, parseVoiceLine, voucherLines } from "./line";
// All fixtures are synthetic: invented items and numbers.
const TODAY = "2026-12-20";
const irt = { base: "IRT", today: TODAY };
const irr = { base: "IRR", today: TODAY };

describe("a spoken invoice line", () => {
  const text = "ردیف کاغذ آچهار تعداد ۵ قیمت ۱۲۰ هزار تومان";
  it("reads item words, quantity and unit price", () => {
    const f = parseVoiceLine(text, irt);
    expect(f.item?.value.name).toBe("کاغذ آچهار");
    expect(f.qty?.value).toBe("5");
    expect(f.unitPrice?.value).toEqual({ minor: "120000", unit: "IRT" });
  });
  it("turns toman into rial times ten when the books are in rial, as an integer", () => {
    const f = parseVoiceLine(text, irr);
    expect(f.unitPrice?.value).toEqual({ minor: "1200000", unit: "IRR" });
  });
  it("reads an English sentence", () => {
    const f = parseVoiceLine("line copper pipe qty 3 price 2500", { base: "IQD", today: TODAY });
    expect(f.item?.value.name).toBe("copper pipe");
    expect(f.qty?.value).toBe("3");
    expect(f.unitPrice?.value).toEqual({ minor: "2500", unit: "IQD" });
  });
  it("derives the unit price from a spoken total, rounded half up in whole minor units", () => {
    const f = parseVoiceLine("line copper pipe qty 3 total 1000", { base: "IQD", today: TODAY });
    expect(f.unitPrice?.value.minor).toBe("333");
  });
  it("leaves fields it did not hear out", () => {
    const f = parseVoiceLine("line copper pipe", { base: "IQD", today: TODAY });
    expect(f.qty).toBeUndefined();
    expect(f.unitPrice).toBeUndefined();
  });
});

describe("line amounts stay integer", () => {
  it("multiplies exactly and rounds half up", () => {
    expect(lineAmountMinor("5", "120000")).toBe("600000");
    expect(lineAmountMinor("2.5", "3")).toBe("8");
    expect(lineAmountMinor("0.5", "1")).toBe("1");
  });
  it("refuses unusable input", () => {
    expect(lineAmountMinor("x", "5")).toBeNull();
    expect(lineAmountMinor("1", "5.5")).toBeNull();
  });
});

describe("item matching", () => {
  const items = [
    { id: "1", name: "Copper pipe 15mm", code: "CP-15" },
    { id: "2", name: "Copper elbow", code: "CE-1" },
    { id: "3", name: "Basin tap", barcode: "6219990001112" },
  ];
  it("ranks the best name match first", () => {
    expect(matchItems("copper pipe", items).map((i) => i.id)).toEqual(["1", "2"]);
  });
  it("matches by code and barcode and returns nothing for noise", () => {
    expect(matchItems("cp-15", items).map((i) => i.id)).toEqual(["1"]);
    expect(matchItems("6219990001112", items).map((i) => i.id)).toEqual(["3"]);
    expect(matchItems("zzz", items)).toEqual([]);
    expect(matchItems("", items)).toEqual([]);
  });
});

describe("reviewed result to form values", () => {
  it("a voucher gets the amount on both sides and the person on the debit line, accounts left empty", () => {
    const lines = voucherLines({ amountMinor: "50000", unit: "IQD", partyId: "p1" });
    expect(lines).toEqual([
      { party: "p1", debit: "50000", credit: "" },
      { debit: "", credit: "50000" },
    ]);
  });
  it("a voucher without a person has no party key", () => {
    expect(voucherLines({ amountMinor: "50000", unit: "IQD", partyId: "" })[0]).not.toHaveProperty("party");
  });
  it("an invoice line keeps the spoken price, else the item's own, and never a zero quantity", () => {
    expect(invoiceLineFill({ qty: "3", priceMinor: "2500" }, "900")).toEqual({ qty: "3", price: "2500" });
    expect(invoiceLineFill({ qty: "0", priceMinor: "" }, "900")).toEqual({ qty: "1", price: "900" });
  });
});
