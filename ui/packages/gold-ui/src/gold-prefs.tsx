import { useT } from "@sarbast/i18n";
import { PrefCheck, PrefGroup, PrefNumber } from "@sarbast/ui-kit";

/** Device-preference names of the gold options (Tahesab TSETTINGS, gold-only rows). */
export const GOLD_PREF = {
  overdraw: "gold.overdraw",
  conditional: "gold.conditional",
  wageMin: "gold.wageMin",
  wageMax: "gold.wageMax",
  lateGold: "gold.penalty.lateGold",
  lateMoney: "gold.penalty.lateMoney",
  earlyGold: "gold.penalty.earlyGold",
  earlyMoney: "gold.penalty.earlyMoney",
} as const;

/** Gold-only settings page: stock warnings, conditional gold and the allowed wage range. */
export function GoldPrefsPage() {
  const t = useT();
  return (
    <div className="flex flex-col gap-3" data-testid="gold-prefs">
      <PrefGroup title={t("gold.prefs.stock.title")}>
        <PrefCheck name={GOLD_PREF.overdraw} label={t("gold.prefs.stock.overdraw")} />
        <PrefCheck name={GOLD_PREF.conditional} label={t("gold.prefs.stock.conditional")} />
      </PrefGroup>
      <PrefGroup title={t("gold.prefs.penalty.title")}>
        <PrefCheck name={GOLD_PREF.lateGold} label={t("gold.prefs.penalty.late_gold")} fallback />
        <PrefCheck name={GOLD_PREF.lateMoney} label={t("gold.prefs.penalty.late_money")} fallback />
        <PrefCheck name={GOLD_PREF.earlyGold} label={t("gold.prefs.penalty.early_gold")} />
        <PrefCheck name={GOLD_PREF.earlyMoney} label={t("gold.prefs.penalty.early_money")} />
      </PrefGroup>
      <PrefGroup title={t("gold.prefs.wage.title")}>
        <PrefNumber name={GOLD_PREF.wageMin} label={t("gold.prefs.wage.min")} min={0} max={100} fallback={0} />
        <PrefNumber name={GOLD_PREF.wageMax} label={t("gold.prefs.wage.max")} min={0} max={100} fallback={100} />
      </PrefGroup>
    </div>
  );
}
