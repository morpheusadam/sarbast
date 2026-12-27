// @ts-expect-error node builtins come from the test runner (no @types/node in this package)
import { readFileSync } from "node:fs";
// @ts-expect-error see above
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  autoMap,
  isCutoffDate,
  loadMemory,
  mapRows,
  mappingProblem,
  openingLines,
  parseTable,
  planImport,
  presetById,
  saveMemory,
  tieOut,
  type MapContext,
} from "./import-mapping";

declare const __dirname: string;
const fixture = (n: string) => readFileSync(resolve(__dirname, "../../../test-kit/fixtures/import", n), "utf8");

/** Test-only converter: plain digits with optional thousands commas, 0 decimals. */
const toMinor = (t: string) => {
  const s = t.replace(/[,\s]/g, "");
  return /^\d+$/.test(s) ? s : null;
};
const ctxFor = (presetId: string): MapContext => ({
  source: presetById(presetId).source,
  baseUnit: "IQD",
  sign: presetById(presetId).sign,
  toMinor,
  baseOf: () => null,
});

describe("parseTable", () => {
  it("detects the separator and strips a BOM", () => {
    expect(parseTable("\uFEFFa;b\n1;2").headers).toEqual(["a", "b"]);
    expect(parseTable("a\tb\n1\t2").rows).toEqual([["1", "2"]]);
  });
  it("keeps quoted commas", () => {
    expect(parseTable('a,b\n"1,5",x').rows[0]).toEqual(["1,5", "x"]);
  });
  it("is empty for empty text", () => {
    expect(parseTable("")).toEqual({ headers: [], rows: [] });
  });
});

describe("source presets map their own export", () => {
  const cases: [string, string][] = [
    ["holoo", "holoo.csv"],
    ["sepidar", "sepidar.csv"],
    ["mahak", "mahak.csv"],
    ["tahesab", "tahesab.csv"],
  ];
  for (const [id, file] of cases) {
    it(`${id}: name, id and a balance are found automatically`, () => {
      const t = parseTable(fixture(file));
      const m = autoMap(t.headers, presetById(id));
      expect(m.name).toBeDefined();
      expect(m.ref).toBeDefined();
      expect(mappingProblem(m)).toBeNull();
    });
  }

  it("holoo: debit and credit columns decide the side; duplicates and zero rows are handled", () => {
    const t = parseTable(fixture("holoo.csv"));
    const rows = mapRows(t, autoMap(t.headers, presetById("holoo")), ctxFor("holoo"));
    expect(rows[0]).toMatchObject({ key: "holoo:1001", side: "owes_us", amountMinor: "1500000" });
    expect(rows[1]).toMatchObject({ side: "we_owe", amountMinor: "250000" });
    expect(rows[2]?.side).toBeNull();
    expect(rows[3]?.errors).toContain("duplicate_ref");
    expect(tieOut(rows.filter((r) => !r.errors.length))).toEqual([
      { unit: "IQD", owesUs: "1500000", weOwe: "250000", net: "1250000" },
    ]);
  });

  it("sepidar: signed balance, thousands commas, negative = we owe", () => {
    const t = parseTable(fixture("sepidar.csv"));
    const rows = mapRows(t, autoMap(t.headers, presetById("sepidar")), ctxFor("sepidar"));
    expect(rows[0]).toMatchObject({ side: "owes_us", amountMinor: "3200000", unit: "IQD" });
    expect(rows[1]).toMatchObject({ side: "we_owe", amountMinor: "450000" });
  });

  it("mahak: a row without a name is an error and is never imported", () => {
    const t = parseTable(fixture("mahak.csv"));
    const rows = mapRows(t, autoMap(t.headers, presetById("mahak")), ctxFor("mahak"));
    expect(rows[2]?.errors).toContain("name_required");
    const plan = planImport(rows, new Set());
    expect(plan.fresh).toHaveLength(2);
    expect(plan.invalid).toHaveLength(1);
  });

  it("tahesab: positive means we owe; a non-number is flagged", () => {
    const t = parseTable(fixture("tahesab.csv"));
    const rows = mapRows(t, autoMap(t.headers, presetById("tahesab")), ctxFor("tahesab"));
    expect(rows[0]).toMatchObject({ side: "we_owe", amountMinor: "2500000" });
    expect(rows[1]).toMatchObject({ side: "owes_us", amountMinor: "1000000" });
    expect(rows[2]?.errors).toContain("amount_invalid");
  });
});

describe("foreign currency needs a rate", () => {
  it("flags base_missing, and fills base when a rate is known", () => {
    const t = parseTable("name,balance,currency\nA,10,USD");
    const m = autoMap(t.headers, presetById("generic"));
    const bad = mapRows(t, m, { ...ctxFor("generic"), baseOf: () => null });
    expect(bad[0]?.errors).toContain("base_missing");
    const ok = mapRows(t, m, { ...ctxFor("generic"), baseOf: () => "1300000" });
    expect(ok[0]).toMatchObject({ baseMinor: "1300000", errors: [] });
  });
});

describe("idempotent re-import", () => {
  it("rows imported before are skipped, nothing is posted twice", () => {
    const t = parseTable(fixture("sepidar.csv"));
    const rows = mapRows(t, autoMap(t.headers, presetById("sepidar")), ctxFor("sepidar"));
    const first = planImport(rows, new Set());
    const again = planImport(rows, new Set(first.fresh.map((r) => r.key)));
    expect(first.fresh.length).toBeGreaterThan(0);
    expect(again.fresh).toHaveLength(0);
    expect(again.already).toHaveLength(first.fresh.length);
  });
  it("opening lines come only from fresh rows that have a balance and a contact", () => {
    const t = parseTable(fixture("sepidar.csv"));
    const rows = mapRows(t, autoMap(t.headers, presetById("sepidar")), ctxFor("sepidar"));
    const ids = new Map(rows.map((r, i) => [r.key, `p${i}`]));
    const lines = openingLines(planImport(rows, new Set()).fresh, ids);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({ side: "we_owe", amount_minor: "450000" });
  });
});

describe("cutoff date and memory", () => {
  it("validates the cutoff", () => {
    expect(isCutoffDate("2026-12-31")).toBe(true);
    expect(isCutoffDate("31/12/2026")).toBe(false);
  });
  it("remembers keys and mappings per company", () => {
    const data: Record<string, string> = {};
    const store = { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v) };
    saveMemory(store, "c1", { keys: ["holoo:1"], parties: {}, mappings: { holoo: { name: 1 } } });
    expect(loadMemory(store, "c1").keys).toEqual(["holoo:1"]);
    expect(loadMemory(store, "c2")).toEqual({ keys: [], parties: {}, mappings: {} });
  });
});
