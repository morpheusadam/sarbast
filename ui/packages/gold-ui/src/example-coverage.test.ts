import { describe, expect, it } from "vitest";

const raw = import.meta.glob("./*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const read = (f: string): string => raw[`./${f}`] ?? "";

/** Every <TextField|LookupField|PickField|SelectField ...> opening tag in `src` that has no `example` prop (dates show today's date by themselves). */
function withoutExample(src: string): string[] {
  const missing: string[] = [];
  for (const m of src.matchAll(/<(TextField|LookupField|PickField|SelectField|NumberField)\b/g)) {
    let depth = 0;
    let end = (m.index ?? 0) + m[0].length;
    for (; end < src.length; end++) {
      const c = src[end];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0 && src[end - 1] !== "=") break;
    }
    const tag = src.slice((m.index ?? 0) + m[0].length, end);
    if (tag.includes("example") || /\btype="date"/.test(tag) || /\{\.\.\.rest\}/.test(tag)) continue;
    const id = /testId=(\{?"[^"]+"|\{`[^`]+`)/.exec(tag)?.[1] ?? /label=\{?([^\n]+)/.exec(tag)?.[1] ?? "?";
    missing.push(`${m[1]} ${id}`);
  }
  return missing;
}

describe("gold forms: every input carries an example hint (G-A11, G-A13, G-C109)", () => {
  for (const f of [
    "vouchers",
    "voucher-fields",
    "voucher-batch",
    "voucher-settle",
    "commitments",
    "fixing",
    "counter-dialogs",
    "worksheet",
    "labels",
    "wholesale",
  ]) {
    it(`${f}.tsx: no field without example=`, () => {
      expect(read(`${f}.tsx`)).not.toBe("");
      expect(withoutExample(read(`${f}.tsx`))).toEqual([]);
    });
  }

  it("the voucher form has no native select left: the kind is a searchable lookup", () => {
    expect(read("vouchers.tsx")).not.toMatch(/<SelectField\b/);
  });

  it("wholesale numbers use the kit decimal inputs and its phone field folds digits", () => {
    const src = read("wholesale.tsx");
    expect(src.match(/inputMode="decimal"/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(src).toMatch(/inputMode="tel"/);
    expect(src).not.toMatch(/type="number"/);
  });
});
