import { describe, expect, it } from "vitest";
import { voucherSide } from "./voucher-side";

describe("voucher line direction (exam row 120)", () => {
  it("says who owes whom from the sign of the balance", () => {
    expect(voucherSide("16.046")).toBe("owes_us");
    expect(voucherSide("-3.5")).toBe("we_owe");
    expect(voucherSide("0")).toBe("settled");
    expect(voucherSide("0.000")).toBe("settled");
  });
});
