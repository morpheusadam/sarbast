/* eslint-disable i18next/no-literal-string -- test ids and field keys, not user-facing text */
import { useLocale, useT } from "@sarbast/i18n";
import { Badge, Button, Input, jalaliToGregorian, NativeSelect, Progress } from "@sarbast/ui-kit";
import { useEffect, useMemo, useState } from "react";
import { useCoreQuery } from "../lib";
import { useShop } from "../shop";
import type { SlipApply } from "./apply";
import { BANK_BY_CODE, BANKS } from "./banks";
import { confidenceLevel, findDuplicateRef, type SlipFields, type SlipUnit } from "./parser";
import { type SlipReaderProvider, slipProvider } from "./provider";

const p2 = (n: number) => String(n).padStart(2, "0");

/** `YYYY/MM/DD` Jalali to an ISO Gregorian date, or "" when it is not a real date. */
export function jalaliToIso(text: string): string {
  const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(text.trim());
  if (!m) return "";
  const g = jalaliToGregorian(Number(m[1]), Number(m[2]), Number(m[3]));
  return `${g.y}-${p2(g.m)}-${p2(g.d)}`;
}

type Phase = "reading" | "ready" | "failed";

function Chip({ value }: { value: number | undefined }) {
  const t = useT();
  if (value === undefined) return <Badge variant="outline">{t("core.slip.not_found")}</Badge>;
  const level = confidenceLevel(value);
  return (
    <Badge
      variant={level === "high" ? "secondary" : level === "mid" ? "outline" : "destructive"}
      data-testid="slip-confidence"
      data-level={level}
    >
      {t(`core.slip.confidence_${level}`)} {Math.round(value * 100)}%
    </Badge>
  );
}

/**
 * Reads one slip image and shows what was found as suggestions with a confidence each. The person checks
 * and edits them, and only then do they go to the payment form. Nothing is posted from here.
 */
export function SlipReview({
  image,
  onApply,
  onClose,
  provider,
}: {
  image: string;
  onApply: (slip: SlipApply) => void;
  onClose: () => void;
  provider?: SlipReaderProvider;
}) {
  const t = useT();
  const locale = useLocale();
  const reader = useMemo(() => provider ?? slipProvider(), [provider]);
  const [phase, setPhase] = useState<Phase>("reading");
  const [progress, setProgress] = useState(0);
  const [found, setFound] = useState<SlipFields>({});
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState<SlipUnit>("rial");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [ref, setRef] = useState("");
  const [bank, setBank] = useState("");
  const [touched, setTouched] = useState({ amount: false, date: false });
  const [attempt, setAttempt] = useState(0);
  const shop = useShop();
  // the shop asks only for the payments that carry this reference; gold keeps its whole list
  const matching = useCoreQuery("core.money.by_reference", { reference: ref }, shop && ref.length >= 4);
  const money = useCoreQuery("core.money.list", {}, !shop);

  useEffect(() => {
    let live = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- (re)start of the read, tied to image/provider/retry
    setPhase("reading");
    setProgress(0);
    reader
      .read(image, (f) => live && setProgress(f))
      .then((f) => {
        if (!live) return;
        setFound(f);
        setAmount(f.amount?.value.digits ?? "");
        setUnit(f.amount?.value.unit ?? "rial");
        setDate(f.date?.value ?? "");
        setTime(f.time?.value ?? "");
        setRef(f.ref?.value ?? "");
        setBank(f.bank?.value ?? "");
        setPhase("ready");
      })
      .catch(() => live && setPhase("failed"));
    return () => {
      live = false;
    };
  }, [reader, image, attempt]);

  // the shop's server compares the references itself
  const duplicate = shop ? matching.data?.[0] : ref ? findDuplicateRef(ref, money.data ?? []) : undefined;
  const iso = jalaliToIso(date);
  const amountOk = /^[1-9]\d*$/.test(amount);
  const dateOk = date === "" || iso !== "";
  const canApply = phase === "ready" && amountOk && dateOk && touched.amount && touched.date;
  const bankName = (code: string) => {
    const b = BANK_BY_CODE[code];
    return b ? (locale === "en" || locale === "tr" || locale === "fr" ? b.en : b.fa) : "";
  };
  const last4 = found.card?.value.join(" / ");

  const field = (
    label: string,
    value: string,
    set: (v: string) => void,
    confidence: number | undefined,
    testid: string,
    opts: { touch?: "amount" | "date"; invalid?: boolean; inputMode?: "numeric" } = {},
  ) => {
    const level = confidence === undefined ? "low" : confidenceLevel(confidence);
    return (
      <label className="grid gap-1">
        <span className="flex items-center justify-between gap-2 text-caption">
          {label}
          <Chip value={confidence} />
        </span>
        <Input
          value={value}
          dir="ltr"
          inputMode={opts.inputMode}
          aria-invalid={opts.invalid || undefined}
          className={level === "high" ? undefined : "ring-2 ring-ring/60"}
          data-testid={testid}
          onFocus={() => opts.touch && setTouched((s) => ({ ...s, [opts.touch!]: true }))}
          onChange={(e) => {
            set(e.target.value);
            if (opts.touch) setTouched((s) => ({ ...s, [opts.touch!]: true }));
          }}
        />
      </label>
    );
  };

  return (
    <section className="grid gap-3 rounded-lg border p-3" aria-label={t("core.slip.title")} data-testid="slip-review">
      <h3 className="text-body font-medium">{t("core.slip.title")}</h3>
      {phase === "reading" ? (
        <div className="grid gap-2" role="status" data-testid="slip-reading">
          <span className="text-caption">{t("core.slip.reading")}</span>
          <Progress value={Math.round(progress * 100)} />
        </div>
      ) : null}
      {phase === "failed" ? (
        <div className="grid gap-2" role="alert" data-testid="slip-failed">
          <span>{t("core.slip.failed")}</span>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
              {t("core.slip.retry")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={onClose}>
              {t("core.slip.cancel")}
            </Button>
          </div>
        </div>
      ) : null}
      {phase === "ready" ? (
        <>
          <p className="text-caption text-muted-foreground" data-testid="slip-banner">
            {t("core.slip.banner")}
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {field(
              t("core.slip.amount"),
              amount,
              (v) => setAmount(v.replace(/\D/g, "")),
              found.amount?.confidence,
              "slip-amount",
              {
                touch: "amount",
                invalid: !amountOk && touched.amount,
                inputMode: "numeric",
              },
            )}
            <label className="grid gap-1">
              <span className="text-caption">{t("core.slip.unit")}</span>
              <NativeSelect value={unit} onChange={(e) => setUnit(e.target.value as SlipUnit)} data-testid="slip-unit">
                <option value="rial">{t("core.slip.unit_rial")}</option>
                <option value="toman">{t("core.slip.unit_toman")}</option>
              </NativeSelect>
            </label>
            {field(t("core.slip.date"), date, setDate, found.date?.confidence, "slip-date", {
              touch: "date",
              invalid: !dateOk,
            })}
            {field(t("core.slip.time"), time, setTime, found.time?.confidence, "slip-time")}
            {field(t("core.slip.reference"), ref, setRef, found.ref?.confidence, "slip-ref")}
            <label className="grid gap-1">
              <span className="flex items-center justify-between gap-2 text-caption">
                {t("core.slip.bank")}
                <Chip value={found.bank?.confidence} />
              </span>
              <NativeSelect value={bank} onChange={(e) => setBank(e.target.value)} data-testid="slip-bank">
                <option value="" />
                {BANKS.map((b) => (
                  <option key={b.code} value={b.code}>
                    {bankName(b.code)}
                  </option>
                ))}
              </NativeSelect>
            </label>
          </div>
          {last4 ? (
            <p className="text-caption" data-testid="slip-card">
              {t("core.slip.card_last4", { last4 })}
            </p>
          ) : null}
          {found.payer || found.payee ? (
            <p className="text-caption text-muted-foreground" data-testid="slip-names">
              {[
                found.payer && `${t("core.slip.payer")}: ${found.payer.value}`,
                found.payee && `${t("core.slip.payee")}: ${found.payee.value}`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          ) : null}
          {shop && matching.isError ? (
            <p role="alert" className="text-caption text-destructive" data-testid="slip-unchecked">
              {t("core.slip.duplicate_unchecked")}
            </p>
          ) : null}
          {duplicate ? (
            <p role="alert" className="text-caption font-medium text-destructive" data-testid="slip-duplicate">
              {t("core.slip.duplicate", { number: duplicate.number })}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={!canApply}
              data-testid="slip-apply"
              onClick={() => onApply({ amount, unit, date: iso, reference: ref, bank: bankName(bank) })}
            >
              {t("core.slip.apply")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={onClose} data-testid="slip-cancel">
              {t("core.slip.cancel")}
            </Button>
            {!canApply ? (
              <span className="text-caption text-muted-foreground">{t("core.slip.check_first")}</span>
            ) : null}
          </div>
        </>
      ) : null}
    </section>
  );
}
