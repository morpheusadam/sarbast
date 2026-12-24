import { describe, expect, it } from "vitest";
import ar from "../../i18n/messages/ar.json" with { type: "json" };
import ckb from "../../i18n/messages/ckb.json" with { type: "json" };
import en from "../../i18n/messages/en.json" with { type: "json" };
import fa from "../../i18n/messages/fa.json" with { type: "json" };
import fr from "../../i18n/messages/fr.json" with { type: "json" };
import tr from "../../i18n/messages/tr.json" with { type: "json" };
import {
  allFields,
  cleanExtra,
  composeNote,
  DESC_IDS,
  descFor,
  EXTRAS,
  extraShown,
  findSub,
  isCoreField,
  kindFor,
  SUB_IDS,
  subForKind,
  TABS,
} from "./voucher-tabs";

const LOCALES = ["fa", "en", "ckb", "ar", "tr", "fr"] as const;
const CATALOGS: Record<string, Record<string, string>> = { ar, ckb, en, fa, fr, tr };
const messages = (loc: string): Record<string, string> => CATALOGS[loc] ?? {};
describe("voucher tabs (Tahesab TADDINSANAD structure)", () => {
  it("has the 17 Tahesab tabs and unique sub-type ids", () => {
    expect(TABS).toHaveLength(17);
    expect(new Set(SUB_IDS).size).toBe(SUB_IDS.length);
    for (const tab of TABS) expect(tab.subs.length).toBeGreaterThan(0);
  });

  it("every field is a native input or a known extra, at most 16 extras per sub-type", () => {
    for (const tab of TABS) {
      for (const s of tab.subs) {
        const extras = allFields(s).filter((id) => !isCoreField(id));
        expect(extras.length).toBeLessThanOrEqual(16);
        for (const id of allFields(s)) expect(isCoreField(id) || id in EXTRAS, `${s.id}:${id}`).toBe(true);
        if (s.desc) for (const d of s.desc) expect(DESC_IDS).toContain(d);
      }
    }
  });

  it("maps sub-types to line kinds in both directions and back", () => {
    for (const tab of TABS) {
      for (const s of tab.subs) {
        if (!s.k) continue;
        expect(kindFor(s, "in")).toBe(s.k[0]);
        expect(kindFor(s, "out")).toBe(s.k[1]);
        expect(subForKind(s.k[0], tab.id)?.sub.k).toContain(s.k[0]);
      }
    }
    expect(findSub(SUB_IDS[0] as string)?.sub.id).toBe(SUB_IDS[0]);
    for (const tab of TABS)
      for (const s of tab.subs)
        for (const d of ["in", "out"] as const) {
          const id = descFor(s, d);
          if (id) expect(DESC_IDS).toContain(id);
        }
  });

  it("keeps only known extra values and composes a record note", () => {
    const ids = Object.keys(EXTRAS).slice(0, 2);
    const clean = cleanExtra({ [ids[0] as string]: " a ", [ids[1] as string]: "", bogus: "x" }, ids);
    expect(clean).toEqual({ [ids[0] as string]: "a" });
    expect(cleanExtra({}, ids)).toBeUndefined();
    expect(composeNote("Label", clean, (id) => id)).toContain("Label");
  });

  it("has every tab, op, field and description label in all 6 locales", () => {
    for (const loc of LOCALES) {
      const m = messages(loc);
      const need = [
        ...TABS.map((x) => `gold.voucher.tab.${x.id}`),
        ...SUB_IDS.map((id) => `gold.voucher.op.${id}`),
        ...Object.keys(EXTRAS).map((id) => `gold.voucher.f.${id}`),
        ...DESC_IDS.map((id) => `gold.voucher.desc.${id}`),
      ];
      const missing = need.filter((k) => !(k in m) || !m[k]);
      expect(missing, `${loc} missing`).toEqual([]);
    }
  });

  it("shows a typed date and number the way people read them in the note (F29)", () => {
    const show = extraShown({ date: (iso) => `D(${iso})`, number: (v) => `N(${v})` });
    expect(show("cheque_date", "2026-12-24")).toBe("D(2026-12-24)");
    expect(show("cheque_date", "soon")).toBe("soon");
    expect(show("cheque_no", "300123")).toBe("300123");
    expect(composeNote("Cheque", { cheque_date: "2026-12-24", note: "x" }, (id) => id, show)).toBe(
      "Cheque | cheque_date: D(2026-12-24) | note: x",
    );
  });
});
