import { useT } from "@sarbast/i18n";
import { Button } from "@sarbast/ui-kit";
import { Calculator } from "lucide-react";
import { useState } from "react";
import { TextField } from "./ui";
import { gramsToMg, mgToGrams, percentToBp, weightPenaltyMg } from "./penalty-math";

/** Late fee / early bonus on a weight debt; a late fee can be added to the batch as a gold-in row. */
export function WeightPenalty({ onAdd }: { onAdd: (grams: string, note: string) => void }) {
  const t = useT();
  const [owed, setOwed] = useState("");
  const [days, setDays] = useState("");
  const [grace, setGrace] = useState("0");
  const [late, setLate] = useState("");
  const [perDay, setPerDay] = useState("");
  const [early, setEarly] = useState("");

  const owedMg = gramsToMg(owed);
  const dayCount = /^-?\d+$/.test(days.trim()) ? Number(days) : null;
  const ready = owedMg !== null && dayCount !== null;
  const mg = ready
    ? weightPenaltyMg({
        owedMg,
        days: dayCount,
        graceDays: Number.parseInt(grace, 10) || 0,
        lateBp: percentToBp(late || "0") ?? 0,
        perDayMg: gramsToMg(perDay || "0") ?? 0n,
        earlyBp: percentToBp(early || "0") ?? 0,
      })
    : 0n;

  return (
    <div className="space-y-3 rounded-lg border p-3" data-testid="weight-penalty">
      <p className="flex items-center gap-2 font-medium text-sm">
        <Calculator aria-hidden className="size-4" />
        {t("gold.voucher.penalty.title")}
      </p>
      <p className="text-muted-foreground text-sm">{t("gold.voucher.penalty.description")}</p>
      <div className="grid gap-3 md:grid-cols-3 lg:grid-cols-6">
        <TextField
          label={t("gold.voucher.penalty.owed")}
          weigh
          value={owed}
          onChange={setOwed}
          dir="ltr"
          inputMode="decimal"
          entry="weight"
          example={t("gold.example.weight")}
          autoFocus
          testId="penalty-owed"
        />
        <TextField
          label={t("gold.voucher.penalty.days")}
          value={days}
          onChange={setDays}
          dir="ltr"
          inputMode="decimal"
          testId="penalty-days"
          entry="number"
          example={t("gold.example.count")}
        />
        <TextField
          label={t("gold.voucher.penalty.grace")}
          value={grace}
          onChange={setGrace}
          dir="ltr"
          inputMode="decimal"
          entry="number"
          example={t("gold.example.count")}
        />
        <TextField
          label={t("gold.voucher.penalty.late")}
          value={late}
          onChange={setLate}
          dir="ltr"
          inputMode="decimal"
          entry="percent"
          example={t("gold.example.percent")}
          testId="penalty-late"
        />
        <TextField
          label={t("gold.voucher.penalty.per_day")}
          weigh
          value={perDay}
          onChange={setPerDay}
          dir="ltr"
          inputMode="decimal"
          entry="weight"
          example={t("gold.example.weight")}
        />
        <TextField
          label={t("gold.voucher.penalty.early")}
          value={early}
          onChange={setEarly}
          dir="ltr"
          inputMode="decimal"
          entry="percent"
          example={t("gold.example.percent")}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p data-testid="penalty-result" className="font-medium">
          {mg > 0n
            ? t("gold.voucher.penalty.fee", { grams: mgToGrams(mg) })
            : mg < 0n
              ? t("gold.voucher.penalty.bonus", { grams: mgToGrams(-mg) })
              : t("gold.voucher.penalty.none")}
        </p>
        <Button
          type="button"
          variant="outline"
          disabled={mg <= 0n}
          onClick={() => onAdd(mgToGrams(mg), t("gold.voucher.penalty.note"))}
          data-testid="penalty-add"
        >
          {t("gold.voucher.penalty.add")}
        </Button>
      </div>
    </div>
  );
}
