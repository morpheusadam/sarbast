import type { Item, Party } from "@sarbast/client-core";
import { describe, expect, it } from "vitest";

import { parseSlip } from "../slip/parser";
import { invoiceSource, slipDraft } from "./drafts";

const item = { id: "i", name: "ring", unit: "piece", price: { unit: "USD", minor: "1000" } } as unknown as Item;
const line = { itemId: "i", name: "ring", qty: "3" };

describe("the start of an invoice from what was said", () => {
  it("keeps a total that does not divide evenly", () => {
    const [made] = invoiceSource({ kind: "sale", lines: [line], totalMinor: "2000000" }, [item]).lines;
    expect(made?.unit_price.minor).toBe("666667");
    expect(3n * 666667n - BigInt(made?.discount.minor ?? "0")).toBe(2000000n);
  });

  it("leaves the price empty when none was said, so a foreign one is never copied as home money", () => {
    const [made] = invoiceSource({ kind: "sale", lines: [line] }, [item]).lines;
    expect(made?.unit_price.minor).toBe("");
  });
});

describe("who a bank message is about", () => {
  const parties = [{ id: "p", name: "Ahmadi" }] as unknown as Party[];

  it("may be guessed from an invoice only when the message names nobody", () => {
    const silent = parseSlip("بانک ملت\nواریز:1,500,000\nمانده:9,000,000 ریال");
    expect(slipDraft(silent, [], parties).mayGuess).toBe(true);
    const named = { ...silent, payer: { value: "Somebody Else", confidence: 1 } } as typeof silent;
    expect(slipDraft(named, [], parties).mayGuess).toBeUndefined();
  });
});
