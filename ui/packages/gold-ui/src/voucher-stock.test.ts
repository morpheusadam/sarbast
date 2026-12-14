import { describe, expect, it } from "vitest";
import { karatStockHint } from "./voucher-stock";

describe("voucher stock hint (exam row 84)", () => {
  const rows = [{ karat: 18, weight: "20.6", pieces: 4 }];
  it("keeps tagged pieces apart from loose gold", () => {
    expect(karatStockHint(rows, 18, "8.571")).toEqual({
      tagged: { weight: "20.6", pieces: 4 },
      loose: "8.571",
    });
  });
  it("shows loose gold even when the karat has no tagged piece", () => {
    expect(karatStockHint(rows, 21, "8.571")).toEqual({ tagged: undefined, loose: "8.571" });
  });
  it("hides a zero or missing loose balance", () => {
    expect(karatStockHint(rows, 18, "0.000").loose).toBeUndefined();
    expect(karatStockHint(rows, 18, undefined).loose).toBeUndefined();
  });
});
