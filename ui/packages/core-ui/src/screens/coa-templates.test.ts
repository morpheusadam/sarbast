import { describe, expect, it } from "vitest";
import { CORE_COA_TEMPLATES, defaultTemplate, resolveCoa, templatesFor } from "./coa-templates";

const gold = { id: "gold_shop", labelKey: "l", descriptionKey: "d", editions: ["gold"], rows: [] } as const;
const all = [...CORE_COA_TEMPLATES, gold];

describe("coa templates", () => {
  it("offers the gold chart only to the gold edition", () => {
    expect(templatesFor(all, "general").map((t) => t.id)).toEqual(["general", "exchange"]);
    expect(templatesFor(all, "gold").map((t) => t.id)).toContain("gold_shop");
  });
  it("preselects the edition's own chart, else general", () => {
    expect(defaultTemplate(all, "gold")?.id).toBe("gold_shop");
    expect(defaultTemplate(all, "inventory")?.id).toBe("general");
  });
  it("lists parents before children and uses unique codes", () => {
    for (const t of CORE_COA_TEMPLATES) {
      const seen = new Set<string>();
      for (const r of t.rows) {
        if (r.parent) expect(seen.has(r.parent)).toBe(true);
        expect(seen.has(r.code)).toBe(false);
        seen.add(r.code);
      }
    }
  });
  it("names rows through the translator and marks groups", () => {
    const rows = resolveCoa(CORE_COA_TEMPLATES[0], (k) => `T(${k})`);
    expect(rows[0]).toMatchObject({ code: "1000", name: "T(core.coa.assets)", is_group: true });
    expect(rows[1]).toMatchObject({ parent_code: "1000", is_group: false });
    expect(resolveCoa(undefined, (k) => k)).toEqual([]);
  });
});
