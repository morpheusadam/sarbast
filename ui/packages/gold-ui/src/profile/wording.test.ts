import { afterEach, describe, expect, it } from "vitest";
import { isMessageKey, setMessageOverlay, translate, type MessageKey } from "@sarbast/i18n";
import { goldMessageOverrides } from "./wording";

const locales = ["en", "fa", "ckb", "ar", "tr", "fr"] as const;
const raw = import.meta.glob("../../../i18n/messages/*.json", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const catalogs = Object.fromEntries(
  locales.map((l) => [l, JSON.parse(raw["../../../i18n/messages/" + l + ".json"] ?? "{}") as Record<string, string>]),
) as Record<(typeof locales)[number], Record<string, string>>;
const entries = Object.entries(goldMessageOverrides);
const params = (text: string): string => (text.match(/\{[a-zA-Z_]+\}/g) ?? []).sort().join(",");

describe("gold wording overlay (Tahesab)", () => {
  afterEach(() => setMessageOverlay(null));

  it("has overrides", () => {
    expect(entries.length).toBeGreaterThan(100);
  });

  it("every override base key and target key exists in all 6 locales", () => {
    for (const [base, target] of entries) {
      expect(isMessageKey(base), base).toBe(true);
      expect(isMessageKey(target), target).toBe(true);
      for (const l of locales) {
        expect(catalogs[l][base], `${l}:${base}`).toBeDefined();
        expect(catalogs[l][target], `${l}:${target}`).toBeDefined();
      }
    }
  });

  it("targets keep the placeholders of the base message", () => {
    for (const [base, target] of entries) {
      for (const l of locales) {
        expect(params(catalogs[l][target] ?? ""), `${l}:${base}`).toBe(params(catalogs[l][base] ?? ""));
      }
    }
  });

  it("is inactive outside the gold profile", () => {
    expect(translate("core.nav.help", "fa")).toBe("راهنما");
    expect(translate("gold.tags.title", "fa")).toBe("قطعه‌های برچسب‌دار");
  });

  it("re-words window titles, headings and buttons in the gold profile", () => {
    setMessageOverlay(goldMessageOverrides);
    expect(translate("core.nav.help", "fa")).toBe("کمک");
    expect(translate("core.contact.title", "fa")).toBe("حساب، مشتری");
    expect(translate("gold.tags.title", "fa")).toBe("لیست اتیکت‌ها");
    expect(translate("gold.rates.title", "fa")).toBe("قیمت گذاری");
    expect(translate("gold.nav.assay", "fa")).toBe("عیار کردن");
    expect(translate("core.contact.new", "fa")).toBe("مشتری جدید");
    expect(translate("gold.tags.remove_piece" as MessageKey, "fa")).toBe("حذف اتیکت");
    expect(translate("gold.tags.piece", "fa", { n: 3 })).toContain("اتیکت");
  });

  it("leaves other languages' meaning intact", () => {
    setMessageOverlay(goldMessageOverrides);
    expect(translate("core.nav.help", "en")).toBe("Help");
  });
});
