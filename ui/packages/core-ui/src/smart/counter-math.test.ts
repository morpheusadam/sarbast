import { expect, test } from "vitest";
import { cartTotal, split, step, typedQty } from "./counter-math";

test("the total adds lines and tax without floats", () => {
  expect(
    cartTotal(
      [
        { item: "a", qty: "1.5", price: "1000" },
        { item: "b", qty: "3", price: "200" },
      ],
      ["0", "10"],
    ).total,
  ).toBe(2160n);
});

test.each([
  ["cash", null, { cash: 900n, card: 0n, change: 0n, owed: 0n }],
  ["cash", 1000n, { cash: 900n, card: 0n, change: 100n, owed: 0n }],
  ["cash", 500n, { cash: 500n, card: 0n, change: 0n, owed: 400n }],
  ["card", 1000n, { cash: 0n, card: 900n, change: 0n, owed: 0n }],
  ["mixed", 400n, { cash: 400n, card: 500n, change: 0n, owed: 0n }],
  ["credit", null, { cash: 0n, card: 0n, change: 0n, owed: 900n }],
  ["credit", 300n, { cash: 300n, card: 0n, change: 0n, owed: 600n }],
] as const)("%s with %s handed over", (way, given, expected) => {
  expect(split(900n, way, given)).toEqual(expected);
});

test("stepping a quantity never reaches nothing", () => {
  expect(step("1", -1)).toBe("1");
  expect(step("2.5", 1)).toBe("3.5");
  expect(step("1.25", -1)).toBe("0.25");
});

test("typed quantities read Persian and Arabic digits and refuse empty or zero", () => {
  expect(typedQty("۲")).toBe("2");
  expect(typedQty("١٫٥")).toBe("1.5");
  expect(typedQty("")).toBeNull();
  expect(typedQty("۰")).toBeNull();
  expect(step("۲", 1)).toBe("3");
});
