import { describe, expect, it } from "vitest";
import {
  DEMO_PARTIES,
  demoLines,
  hideSample,
  isSample,
  loadSample,
  markSample,
  saveSample,
  seeded,
  visibleCompanies,
} from "./sample-company";

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe("sample company", () => {
  it("flags a company as sample and waits for its demo data", () => {
    const s = markSample(loadSample(mem()), "abc", "2026-01-01");
    expect(isSample(s, "abc")).toBe(true);
    expect(isSample(s, "other")).toBe(false);
    expect(isSample(s, "demo-7")).toBe(true);
    expect(s.seed).toBe("abc");
    expect(seeded(s).seed).toBeNull();
  });
  it("soft delete hides the sample and keeps the record", () => {
    const store = mem();
    const s = hideSample(markSample(loadSample(store), "abc", "2026-01-01"), "abc");
    saveSample(store, s);
    const back = loadSample(store);
    expect(back.slugs).toContain("abc");
    expect(back.hidden).toEqual(["abc"]);
    expect(back.seed).toBeNull();
    expect(visibleCompanies([{ slug: "abc" }, { slug: "mine" }], back)).toEqual([{ slug: "mine" }]);
  });
  it("survives a corrupt store", () => {
    const store = mem();
    store.setItem("sarbast.sample", "{nope");
    expect(loadSample(store)).toEqual({ slugs: [], hidden: [], seed: null });
  });
  it("demo opening balances tie out and respect the currency scale", () => {
    const ids = new Map(DEMO_PARTIES.map((p) => [p.id, `id-${p.id}`]));
    const l2 = demoLines(ids, 2);
    expect(l2).toHaveLength(3);
    expect(l2[0]?.amount_minor).toBe("120000");
    expect(demoLines(ids, 0)[0]?.amount_minor).toBe("1200");
    expect(demoLines(new Map(), 2)).toEqual([]);
  });
});
