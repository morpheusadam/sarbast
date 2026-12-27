import { describe, expect, it } from "vitest";
import ar from "../../../i18n/messages/ar.json";
import ckb from "../../../i18n/messages/ckb.json";
import en from "../../../i18n/messages/en.json";
import fa from "../../../i18n/messages/fa.json";
import fr from "../../../i18n/messages/fr.json";
import tr from "../../../i18n/messages/tr.json";

const others: Record<string, Record<string, string>> = { fa, ar, ckb, fr, tr };

// UX-13: every system account the setup wizard names comes with a real translation in all six locales.
describe("system account names", () => {
  const keys = Object.keys(en as Record<string, string>).filter((k) => k.startsWith("core.setup.sys."));
  it("covers the base and gold accounts", () => {
    expect(keys.length).toBeGreaterThanOrEqual(27);
  });
  for (const l of Object.keys(others)) {
    it(`${l} has its own name for each`, () => {
      const m = others[l] ?? {};
      const same = keys.filter((k) => !m[k] || m[k] === (en as Record<string, string>)[k]);
      expect(same).toEqual([]);
    });
  }
});

// Sorani is fully translated: no key may fall back to English by being empty.
describe("ckb completeness", () => {
  it("has no empty value", () => {
    const empty = Object.entries(ckb as Record<string, string>)
      .filter(([, v]) => v === "")
      .map(([k]) => k);
    expect(empty).toEqual([]);
  });
});
