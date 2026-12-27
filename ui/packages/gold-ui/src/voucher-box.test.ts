import { describe, expect, it } from "vitest";
import { defaultBoxId, defaultDocUnit, type BoxChoice } from "./voucher-box";

const boxes: BoxChoice[] = [
  { id: "a", name: "Main", kind: "cash", balance: { unit: "IRR" } },
  { id: "b", name: "Dollar box", kind: "cash", balance: { unit: "USD" } },
  { id: "c", name: "Bank", kind: "bank", balance: { unit: "USD" } },
];

describe("defaultBoxId", () => {
  it("takes the named cash box first, ignoring case and spaces", () => {
    expect(defaultBoxId(boxes, { default_cash_box: " dollar BOX ", default_doc_currency: "IRR" })).toBe("b");
  });
  it("falls back to a cash box in the document currency, never a bank", () => {
    expect(defaultBoxId(boxes, { default_doc_currency: "USD" })).toBe("b");
  });
  it("leaves the pick empty when the company set nothing", () => {
    expect(defaultBoxId(boxes, undefined)).toBe("");
    expect(defaultBoxId(boxes, {})).toBe("");
  });
  it("skips a default the picker does not offer", () => {
    expect(defaultBoxId(boxes, { default_cash_box: "Dollar box" }, (a) => a.balance.unit === "IRR")).toBe("");
  });
});

describe("defaultDocUnit", () => {
  it("is empty for the base unit or an unknown currency", () => {
    expect(defaultDocUnit({ default_doc_currency: "IRR" }, "IRR", ["IRR", "USD"])).toBe("");
    expect(defaultDocUnit({ default_doc_currency: "EUR" }, "IRR", ["IRR", "USD"])).toBe("");
    expect(defaultDocUnit(undefined, "IRR", ["IRR"])).toBe("");
  });
  it("is the document currency when it is offered and foreign", () => {
    expect(defaultDocUnit({ default_doc_currency: "USD" }, "IRR", ["IRR", "USD"])).toBe("USD");
  });
});
