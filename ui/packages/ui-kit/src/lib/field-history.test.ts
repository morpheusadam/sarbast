import { beforeEach, describe, expect, it, vi } from "vitest";
import { isRememberable, recentValues, recordValue } from "./field-history";

const mem = new Map<string, string>();
beforeEach(() => {
  mem.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
  } as Storage);
});

describe("field history", () => {
  it("keeps the newest first and de-duplicates", () => {
    recordValue("memo", "Rent");
    recordValue("memo", "Wage");
    recordValue("memo", "Rent");
    expect(recentValues("memo")).toEqual(["Rent", "Wage"]);
  });
  it("never stores IDs, phones or long text", () => {
    expect(isRememberable("0912345678")).toBe(false);
    expect(isRememberable("x".repeat(81))).toBe(false);
    expect(isRememberable("a")).toBe(false);
    expect(isRememberable("Shop rent")).toBe(true);
  });
});
