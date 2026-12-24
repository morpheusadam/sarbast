import { describe, expect, it } from "vitest";
import { drCrDiff } from "./drcr-footer";
import { isStaleMarketRate, MARKET_RATE_MAX_AGE_MS } from "./fx";

describe("drCrDiff", () => {
  it("balances only when both sides match and are non-zero", () => {
    expect(drCrDiff(500n, 500n)).toEqual({ diff: 0n, balanced: true });
    expect(drCrDiff(0n, 0n).balanced).toBe(false);
  });
  it("reports a signed difference without floats", () => {
    expect(drCrDiff(1000n, 400n)).toEqual({ diff: 600n, balanced: false });
    expect(drCrDiff(9007199254740993n, 9007199254740992n).diff).toBe(1n);
  });
});

describe("isStaleMarketRate", () => {
  const now = Date.parse("2026-12-24T12:00:00Z");
  it("is stale after the max age and fresh before it", () => {
    expect(isStaleMarketRate(new Date(now - MARKET_RATE_MAX_AGE_MS - 1000).toISOString(), now)).toBe(true);
    expect(isStaleMarketRate(new Date(now - 60_000).toISOString(), now)).toBe(false);
  });
  it("treats a missing time as not stale (no claim to warn about)", () => {
    expect(isStaleMarketRate("", now)).toBe(false);
  });
});
