import { describe, expect, it } from "vitest";
import { resolveErrorKey } from "./error-key";
import { isMessageKey } from "./translate";

const r = (code: string, issue?: string) =>
  resolveErrorKey({ code, issues: issue ? [{ code: issue }] : [] }, isMessageKey)?.key ?? null;

describe("resolveErrorKey", () => {
  it("prefers the issue key, then the top-level code", () => {
    expect(r("validation", "money.rate_missing")).toBe("core.error.money.rate_missing");
    expect(r("validation", "unknown.thing")).toBe("core.error.validation");
    expect(r("rate_missing")).toBe("core.error.rate_missing");
  });
  it("resolves the contract keys", () => {
    for (const k of ["money.rate_missing", "money.rate_stale", "ledger.period_locked", "gold.fixing.above_balance"]) {
      expect(r("validation", k), k).not.toBeNull();
    }
    for (const k of ["entry_unbalanced", "insufficient_stock", "stale_version"]) expect(r(k), k).not.toBeNull();
  });
  it("maps any *.party_required to the shared contact message", () => {
    expect(r("validation", "voucher.party_required")).not.toBeNull();
    expect(r("validation", "brand_new.party_required")).toBe("core.error.party.required");
  });
  it("resolves a bare field-issue code (the field-error path) through both catalogues", () => {
    expect(r("money.rate_missing")).toBe("core.error.money.rate_missing");
    expect(r("gold.fixing.above_balance")).not.toBeNull();
    expect(r("brand_new.party_required")).toBe("core.error.party.required");
  });
  it("returns null for unknown codes", () => {
    expect(r("no_such_code")).toBeNull();
  });
});
