import { describe, expect, it } from "vitest";

const raw = import.meta.glob("./*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const read = (f: string): string => raw[`./${f}`] ?? "";

describe("gold forms: first field takes focus (G-C103/106/107/111/113/115/116)", () => {
  for (const f of [
    "workshop",
    "gold-calculator",
    "voucher-batch",
    "rates",
    "closing",
    "opening",
    "scale",
    "tafkik",
    "drafts",
  ]) {
    it(`${f}.tsx autofocuses its first field`, () => {
      expect(read(`${f}.tsx`)).toMatch(/<(TextField|LookupField)\b[\s\S]{0,160}?\bautoFocus\b/);
    });
  }
  it("LookupField forwards autoFocus to the lookup", () => {
    const s = read("ui.tsx");
    expect(s).toMatch(/autoFocus=\{autoFocus\}\s+testId=\{testId\}/);
  });
});

describe("gold forms: numeric and code fields carry an example hint (G-A12/G-C98..114)", () => {
  for (const f of [
    "items",
    "stones",
    "tag-forms",
    "making",
    "coins",
    "assay",
    "worksheet",
    "labels",
    "labs",
    "wholesale",
    "opening",
    "plating",
  ]) {
    it(`${f}.tsx has example hints`, () => {
      expect(read(`${f}.tsx`)).toMatch(/example=\{t\("gold\.example\./);
    });
  }
});
