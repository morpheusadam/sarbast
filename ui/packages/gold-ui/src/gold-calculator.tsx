import { useState } from "react";
import {
  convertPurity,
  gramsToMazaneh,
  mazanehToGrams,
  ounceToKg995,
  ounceToUsdPerGram,
  perGramFromMazaneh,
  weightFromTotal,
} from "./gold-calc";
import { useGoldT } from "./lib";
import { Panel, Screen, TextField } from "./ui";

const num = (v: string) => /^\d+(\.\d+)?$/.test(v.trim());
const pick = (v: string, f: (x: string) => string) => (num(v) ? f(v.trim()) : "—");

/** The gold desk calculator (G7, D9): mazaneh, purities, ounce and totals, all decimal text, client side. */
export function GoldCalculatorScreen() {
  const t = useGoldT();
  const [mazaneh, setMazaneh] = useState("");
  const [grams, setGrams] = useState("");
  const [from, setFrom] = useState("750");
  const [to, setTo] = useState("995");
  const [price, setPrice] = useState("");
  const [ounce, setOunce] = useState("");
  const [total, setTotal] = useState("");
  const [rate, setRate] = useState("");
  const purity = (v: string) => (num(v) && Number(v) > 0 && Number(v) <= 1000 ? Number(v) : 0);
  const [f, tt] = [purity(from), purity(to)];
  return (
    <Screen title={t("gold.nav.calculator")}>
      <div className="grid gap-4 md:grid-cols-2" data-testid="gold-calculator">
        <Panel title={t("gold.calc.mazaneh")}>
          <TextField label={t("gold.calc.mazaneh_count")} value={mazaneh} onChange={setMazaneh} inputMode="decimal" dir="ltr" testId="calc-mazaneh" />
          <p data-testid="calc-mazaneh-grams">{pick(mazaneh, (x) => mazanehToGrams(x))} {t("gold.calc.grams_750")}</p>
          <TextField label={t("gold.calc.grams")} value={grams} onChange={setGrams} inputMode="decimal" dir="ltr" testId="calc-grams" />
          <p data-testid="calc-grams-mazaneh">{pick(grams, (x) => gramsToMazaneh(x))} {t("gold.calc.mazaneh_unit")}</p>
          <TextField label={t("gold.calc.price_mazaneh")} value={price} onChange={setPrice} inputMode="decimal" dir="ltr" testId="calc-price" />
          <p data-testid="calc-price-gram">{pick(price, (x) => perGramFromMazaneh(x))} {t("gold.calc.per_gram")}</p>
        </Panel>
        <Panel title={t("gold.calc.purity")}>
          <TextField label={t("gold.calc.purity_from")} value={from} onChange={setFrom} inputMode="numeric" dir="ltr" testId="calc-from" />
          <TextField label={t("gold.calc.purity_to")} value={to} onChange={setTo} inputMode="numeric" dir="ltr" testId="calc-to" />
          <p data-testid="calc-purity-out">{f && tt ? pick(grams, (x) => convertPurity(x, f, tt)) : "—"} {t("gold.calc.grams")}</p>
        </Panel>
        <Panel title={t("gold.calc.ounce")}>
          <TextField label={t("gold.calc.ounce_price")} value={ounce} onChange={setOunce} inputMode="decimal" dir="ltr" testId="calc-ounce" />
          <p data-testid="calc-ounce-gram">{pick(ounce, ounceToUsdPerGram)} {t("gold.calc.usd_per_gram")}</p>
          <p data-testid="calc-ounce-kg">{pick(ounce, ounceToKg995)} {t("gold.calc.usd_per_kg")}</p>
        </Panel>
        <Panel title={t("gold.calc.total")}>
          <TextField label={t("gold.calc.total_amount")} value={total} onChange={setTotal} inputMode="decimal" dir="ltr" testId="calc-total" />
          <TextField label={t("gold.calc.rate_gram")} value={rate} onChange={setRate} inputMode="decimal" dir="ltr" testId="calc-rate" />
          <p data-testid="calc-total-weight">{num(total) && num(rate) && Number(rate) > 0 ? weightFromTotal(total.trim(), rate.trim()) : "—"} {t("gold.calc.grams")}</p>
        </Panel>
      </div>
    </Screen>
  );
}
