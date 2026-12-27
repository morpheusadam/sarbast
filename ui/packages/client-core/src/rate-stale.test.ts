import { describe, expect, it } from "vitest";
import { isRateStale } from "./index";

describe("isRateStale", () => {
  it("matches the envelope code and any issue code", () => {
    expect(isRateStale({ envelope: { code: "rate_stale" } })).toBe(true);
    expect(isRateStale({ envelope: { code: "validation", issues: [{ code: "money.rate_stale" }] } })).toBe(true);
  });

  it("ignores other errors", () => {
    expect(isRateStale({ envelope: { code: "validation", issues: [{ code: "money.rate_missing" }] } })).toBe(false);
    expect(isRateStale(new Error("boom"))).toBe(false);
    expect(isRateStale(null)).toBe(false);
  });
});
