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
const CATALOGS: Record<string, Record<string, string>> = {
  ar,
  ckb,
  en,
  fa,
  fr,
  tr,
};
const messages = (loc: string): Record<string, string> => CATALOGS[loc] ?? {};
describe("voucher tabs (Tahesab TADDINSANAD structure)", () => {
  it("only the known memo-only sub-types stay note-only (no silent new ones)", () => {
    const memo = TABS.flatMap((tab) => tab.subs)
      .filter((s) => s.k === null)
      .map((s) => s.id)
      .sort();
    expect(memo).toEqual(
      [
        "cash_discount",
        "cash_installment",
        "mon_doc_w2m",
        "mon_acc_w2m",
        "mon_both_w2m",
        "bank_cheque_pay",
        "bank_receive",
        "bank_deposit",
        "bank_withdraw",
        "bank_pay",
        "bank_transfer",
        "claim_prior",
        "coin_prior",
        "expense",
        "stone_in",
        "stone_buy",
        "base_out_setter",
        "base_out_done",
        "base_advance",
        "base_out_plating",
        "base_in_tag",
        "base_out_polish",
        "base_out_again",
        "base_out_merge",
        "sm_out_setter",
        "sm_out_done",
        "sm_in_return",
        "sm_advance",
        "sm_in_broken",
        "sm_powdered",
        "fx_buy",
        "fx_buy_plain",
        "goods_buy",
        "goods_in",
        "goods_buy_plain",
        "sh_row",
        "sh_account_get",
        "sh_deposit_get",
        "sh_deposit_cancel",
      ].sort(),
    );
  });

  it("the currency purchase subs post real legs: they ask for both boxes and the amount (F15)", () => {
    const fx = TABS.flatMap((tab) => tab.subs).filter((s) => s.fx);
    expect(fx.map((s) => s.id)).toEqual(["fx_buy", "fx_buy_plain"]);
    for (const s of fx) {
      for (const id of ["fx_box", "pay_box", "fx_amount"]) expect(allFields(s)).toContain(id);
      expect(isCoreField("fx_box") && isCoreField("pay_box")).toBe(true);
    }
  });

  it("the transfer-to-party controls come together (party, amount currency, base value)", () => {
    const money = TABS.flatMap((tab) => tab.subs).filter((s) => s.k?.includes("money_in"));
    expect(money.length).toBeGreaterThan(0);
    const core = ["third", "third_unit", "third_base"];
    for (const id of core) expect(isCoreField(id)).toBe(true);
  });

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

  it("the cheque tab files a real cheque (cheque_in/out) or takes one back (cheque_return)", () => {
    const tab = TABS.find((t) => t.id === "cheque");
    const kinds = tab?.subs.map((s) => s.k);
    expect(kinds).toEqual([
      ["cheque_in", "cheque_out"],
      ["cheque_return", "cheque_return"],
    ]);
    const made = tab?.subs[0];
    expect(made && allFields(made)).toEqual(
      expect.arrayContaining(["cheque_no", "amount", "cheque_bank", "cheque_date"]),
    );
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
    const show = extraShown({
      date: (iso) => `D(${iso})`,
      number: (v) => `N(${v})`,
    });
    expect(show("cheque_date", "2026-12-24")).toBe("D(2026-12-24)");
    expect(show("cheque_date", "soon")).toBe("soon");
    expect(show("cheque_no", "300123")).toBe("300123");
    expect(composeNote("Cheque", { cheque_date: "2026-12-24", note: "x" }, (id) => id, show)).toBe(
      "Cheque | cheque_date: D(2026-12-24) | note: x",
    );
  });
});
