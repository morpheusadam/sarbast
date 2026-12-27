import { describe, expect, it } from "vitest";

const raw = import.meta.glob("./*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** Pass-through wrappers that receive `example` from their callers, and the e-invoice date range. */
const OPT_OUT = new Set(["voucher-defaults.tsx", "voucher-fields.tsx", "worksheet.tsx", "taxinvoice.tsx"]);

function openTags(src: string, name: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(new RegExp(`<${name}\\b`, "g"))) {
    let i = (m.index ?? 0) + m[0].length;
    let depth = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === "/" && depth === 0 && src[i + 1] === ">") break;
      i++;
    }
    out.push(src.slice(m.index ?? 0, i));
  }
  return out;
}

describe("gold-ui hint ceiling: no free-text field without an example", () => {
  it("every TextField (except dates and opted-out wrappers) has an example", () => {
    const bad: string[] = [];
    for (const [file, src] of Object.entries(raw)) {
      const f = file.replace("./", "");
      if (OPT_OUT.has(f) || f.endsWith(".test.tsx")) continue;
      for (const tag of openTags(src, "TextField")) {
        if (/type="date"/.test(tag) || /\bexample=/.test(tag)) continue;
        bad.push(`${f}: ${tag.replace(/\s+/g, " ").slice(0, 70)}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("party, account, karat and currency lookups carry an example", () => {
    const bad: string[] = [];
    for (const [file, src] of Object.entries(raw)) {
      for (const tag of openTags(src, "LookupField")) {
        if (/label=\{t\("[^"]*(party|account|karat|currency)[^"]*"\)\}/.test(tag) && !/\bexample=/.test(tag)) {
          bad.push(`${file}: ${tag.replace(/\s+/g, " ").slice(0, 70)}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});
