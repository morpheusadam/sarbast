import { describe, expect, it } from "vitest";

/**
 * G-A15 placeholder lint: every free-text `<Input>`, `<TextField>` and `<Textarea>` needs an example (R1) or an explicit
 * opt-out marker, so a new field cannot ship without a hint. Numeric / date / password / search / read-only inputs are
 * exempt. Opt-outs: `example=`, `placeholder=`, `data-no-ph` (Input) or `noExample` (TextField).
 * An explicit `placeholder` stays on when the example-hints toggle is off (G-A17: it is a real label, not an example).
 */
const sources = import.meta.glob(["../../core-ui/src/**/*.tsx", "../../gold-ui/src/**/*.tsx", "!**/*.test.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const OPEN = /<(Input|TextField|Textarea)\b/g;
const OK = /\b(example|placeholder|data-no-ph|noExample)\b/;
const EXEMPT =
  /type="(?:number|date|datetime-local|time|checkbox|file|hidden|password|search|radio|range|color)"|inputMode="(?:decimal|numeric)"|\bdisabled\b|\breadOnly\b|NumberInput|\bweigh\b|entry="/;

/** Source of each opening tag (balanced braces so `>` inside `=>` or JSX expressions does not end it early). */
function tagsOf(src: string): { name: string; line: number; tag: string }[] {
  const out: { name: string; line: number; tag: string }[] = [];
  for (const m of src.matchAll(OPEN)) {
    let i = m.index + m[0].length;
    let depth = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0 && src[i - 1] !== "=") break;
      i++;
    }
    out.push({ name: m[1] ?? "", line: src.slice(0, m.index).split("\n").length, tag: src.slice(m.index, i) });
  }
  return out;
}

function missingExamples(src: string): { name: string; line: number }[] {
  return tagsOf(src)
    .filter((x) => !OK.test(x.tag) && !EXEMPT.test(x.tag))
    .map(({ name, line }) => ({ name, line }));
}

/** gold-ui free-text fields still without an example; this ceiling only goes down (the gold-ui slice lowers it, nothing may raise it). */
const GOLD_MAX_MISSING = 31;

describe("placeholder lint (G-A15)", () => {
  it("detects a free-text field without example or opt-out", () => {
    expect(missingExamples('<TextField label="x" value={v} onChange={set} />')).toHaveLength(1);
    expect(missingExamples('<TextField label="x" example={t("a")} />')).toHaveLength(0);
    expect(missingExamples("<Input data-no-ph value={v} onChange={(e) => set(e.target.value)} />")).toHaveLength(0);
    expect(missingExamples('<TextField noExample label="x" />')).toHaveLength(0);
    expect(missingExamples('<Input type="password" />')).toHaveLength(0);
    expect(missingExamples("<Textarea value={n} onChange={(e) => set(e.target.value)} />")).toHaveLength(1);
  });

  it("core-ui has no free-text field without an example", () => {
    const bad: string[] = [];
    for (const [path, src] of Object.entries(sources)) {
      if (!path.includes("/core-ui/")) continue;
      for (const x of missingExamples(src)) bad.push(`${path}:${x.line} <${x.name}>`);
    }
    expect(bad).toEqual([]);
  });

  it("gold-ui never gets more fields without an example than the ceiling", () => {
    let total = 0;
    for (const [path, src] of Object.entries(sources))
      if (path.includes("/gold-ui/")) total += missingExamples(src).length;
    console.log("GOLD_MISSING", total);
    expect(total).toBeLessThanOrEqual(GOLD_MAX_MISSING);
  });
});
