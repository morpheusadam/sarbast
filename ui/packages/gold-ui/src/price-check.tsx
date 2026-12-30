import type { GoldTag } from "@sarbast/client-gold";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
} from "@sarbast/ui-kit";
import { useCodeScan } from "@sotun/kit/react";
import { Camera, ScanBarcode } from "lucide-react";
import { type FormEvent, useCallback, useRef, useState } from "react";
import { findTag } from "./find-tag";
import { iqdOf, useGoldFormat, useGoldQuery } from "./lib";
import { type PriceOptions, priceOf, readPriceOptions, savePriceOptions } from "./price-options";
import { TextField } from "./ui";

const PCT_FIELDS = [
  ["vatPct", "gold.ptags.price.vat"],
  ["factor", "gold.ptags.price.factor"],
  ["profitPlainPct", "gold.ptags.price.profit_plain"],
  ["profitStonePct", "gold.ptags.price.profit_stone"],
  ["wageDiscountPct", "gold.ptags.price.wage_discount"],
] as const;
const FLAG_FIELDS = [
  ["metal", "gold.ptags.price.metal"],
  ["round", "gold.ptags.price.round"],
  ["baseWeight", "gold.ptags.price.base_weight"],
  ["stone", "gold.ptags.price.stone"],
  ["goldPct", "gold.ptags.price.gold_pct_on"],
  ["stonePlain", "gold.ptags.price.stone_plain"],
  ["wageOnly", "gold.ptags.price.wage_only"],
  ["vatOnGold", "gold.ptags.price.vat_on_gold"],
] as const;

/** Scan a piece and read today's price; the next scan replaces it. Sells nothing. */
export function PriceCheck() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} data-testid="price-check">
        <ScanBarcode aria-hidden />
        {t("gold.price_check.title")}
      </Button>
      {open ? <PriceCheckDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export function PriceCheckDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const tags = useGoldQuery("gold.tag.list", {});
  const rate = useGoldQuery("gold.rate.today", {});
  const [code, setCode] = useState("");
  const [asked, setAsked] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const [options, setOptions] = useState<PriceOptions>(readPriceOptions);
  const setOption = (patch: Partial<PriceOptions>) =>
    setOptions((old) => {
      const next = { ...old, ...patch };
      savePriceOptions(next);
      return next;
    });

  // a code scanned before the tags and the rate are here is answered when they arrive
  const lookup = useCallback((value: string) => {
    if (value.trim()) setAsked(value);
  }, []);
  const found: GoldTag | null | undefined =
    asked && tags.data && rate.data ? (findTag(tags.data, asked) ?? null) : undefined;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    lookup(code);
    input.current?.select();
  };
  const [camera, setCamera] = useState(false);
  const scanned = useCallback(
    (value: string) => {
      setCode(value);
      lookup(value);
    },
    [lookup],
  );
  const { attach, failed, supported } = useCodeScan(camera, scanned);

  const parts = found && rate.data ? priceOf(found, rate.data.karats, options) : null;
  const rows = parts
    ? (
        [
          ["gold.price_check.metal", parts.metal],
          ["gold.ptags.price.gold_pct", parts.goldPct],
          ["gold.tags.wage", parts.wage],
          ["gold.ptags.price.profit", parts.profit],
          ["gold.tags.stone", parts.stone],
          ["gold.ptags.price.vat", parts.vat],
        ] as const
      ).filter(([, value]) => value !== "0")
    : [];

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("gold.price_check.title")}</DialogTitle>
          <DialogDescription>{t("gold.price_check.hint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit}>
          <Input
            ref={input}
            autoFocus
            dir="ltr"
            autoComplete="off"
            aria-label={t("gold.tags.tag")}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            data-testid="price-check-code"
          />
          <div className="mt-2 flex flex-col gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!supported}
              onClick={() => setCamera((c) => !c)}
              data-testid="price-check-camera"
            >
              <Camera aria-hidden />
              {camera ? t("kit.scan_camera_off") : t("kit.scan_camera")}
            </Button>
            {!supported ? <p className="text-small text-muted-foreground">{t("kit.scan_unsupported")}</p> : null}
            {camera && failed ? <p className="text-small text-loss">{t("kit.camera_failed")}</p> : null}
            {camera && supported && !failed ? (
              <video ref={attach} autoPlay muted playsInline className="aspect-video w-full rounded-md bg-black" />
            ) : null}
          </div>
        </form>
        <details className="rounded-md border p-3" data-testid="price-options">
          <summary className="cursor-pointer text-small font-medium">{t("gold.ptags.price.more")}</summary>
          <div className="mt-3 grid grid-cols-2 gap-3">
            {PCT_FIELDS.map(([key, label]) => (
              <TextField
                key={key}
                label={t(label)}
                value={options[key]}
                onChange={(v) => setOption({ [key]: v })}
                dir="ltr"
                inputMode="decimal"
                entry="percent"
                example={t("gold.example.percent")}
                testId={`price-opt-${key}`}
              />
            ))}
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {FLAG_FIELDS.map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-small">
                <Checkbox
                  checked={options[key]}
                  onCheckedChange={(on) => setOption({ [key]: on === true })}
                  data-testid={`price-opt-${key}`}
                />
                {t(label)}
              </label>
            ))}
          </div>
        </details>
        <div aria-live="polite" data-testid="price-check-result">
          {found === null ? <p className="text-small text-loss">{t("gold.counter.not_found")}</p> : null}
          {found && parts ? (
            <div className="flex flex-col gap-2">
              <div>
                <p className="text-h3 font-bold">{found.name}</p>
                <p className="text-small text-muted-foreground">
                  {g.karat(found.karat)} · {g.grams(found.weight)} · {t(`gold.tags.st.${found.status}`)}
                </p>
              </div>
              <dl className="flex flex-col gap-1 text-small">
                {rows.map(([label, value]) => (
                  <div key={label} className="flex justify-between">
                    <dt className="text-muted-foreground">{t(label)}</dt>
                    <dd>
                      <Amount value={fmt.amount(iqdOf(value))} />
                    </dd>
                  </div>
                ))}
                {parts.printed ? (
                  <p className="text-small text-muted-foreground" data-testid="price-printed">
                    {t("gold.ptags.price.printed")}
                  </p>
                ) : null}
                <div className="flex justify-between border-t pt-2 text-h3 font-bold">
                  <dt>{t("gold.tags.price")}</dt>
                  <dd className="flex gap-1">
                    <Amount value={fmt.amount(iqdOf(parts.total))} />
                    <span className="text-small">{fmt.currency(baseUnit())}</span>
                  </dd>
                </div>
              </dl>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
