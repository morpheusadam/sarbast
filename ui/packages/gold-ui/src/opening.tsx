import { decAdd, decStr, decSub, isoDate } from "@sarbast/client-core";
import type { Karat, Metal, OpeningLine } from "@sarbast/client-gold";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, matchKey, useLastUsed, useToast } from "@sarbast/ui-kit";
import { useSearch } from "@tanstack/react-router";
import { Plus, Save, Trash2 } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useRef, useState } from "react";
import {
  DEFAULT_FINENESS,
  finenessError,
  assayWeight,
  KARATS,
  positiveError,
  toFineness,
  toGrams,
  useGoldErrorText,
  useGoldFormat,
  useGoldMutation,
  useGoldQuery,
  usePartyOptions,
  workingDay,
} from "./lib";
import { QuickParty } from "./quick-party";
import { GoldBalanceFooter } from "./balance-footer";
import { MetalField } from "./metal-fields";
import { DateBox, LookupField, Screen, TextField, walkForm } from "./ui";

type Kind = "stock" | "owes_us" | "we_owe";
type Entry = OpeningLine & { key: number };
type Posted = { number: string; date: string; lines: OpeningLine[] };

const KINDS: readonly Kind[] = ["stock", "owes_us", "we_owe"];

/** The metal the shop starts with, against opening gold capital. Tagged pieces go in by tag intake. */
export function GoldOpeningScreen() {
  const t = useT();
  const g = useGoldFormat();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const parties = usePartyOptions();
  const save = useGoldMutation("gold.opening.post");
  const [date, setDate] = useState(workingDay);
  const [party, setParty] = useState("");
  const [weight, setWeight] = useState("");
  const picked = (useSearch({ strict: false }) as { metal?: string }).metal;
  const [metal, setMetal] = useState<Metal>(picked === "silver" || picked === "platinum" ? picked : "gold");
  const [fineness, setFineness] = useState("");
  const [assay, setAssay] = useState("");
  const settings = useGoldQuery("gold.settings.get", {});
  const refKarat = (settings.data?.ref_karat ?? 21) as Karat;
  // G-C113: start from what was used last (kind, karat); the karat falls back to the shop's reference karat
  const [kindPick, setKindPick] = useLastUsed("gold.opening.kind", KINDS, "stock");
  const kind = kindPick as Kind;
  const setKind = (k: Kind) => setKindPick(k);
  const [karatPick, setKaratPick] = useLastUsed("gold.opening.karat", KARATS.map(String), String(refKarat));
  const karat = Number(karatPick) as Karat;
  const setKarat = (k: Karat) => setKaratPick(String(k));
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<Entry[]>([]);
  const [tried, setTried] = useState(false);
  const [posted, setPosted] = useState<Posted[]>([]);
  const nextKey = useRef(0);
  const form = useRef<HTMLFormElement>(null);

  const typed = toGrams(weight);
  // an assay (e.g. ingot at 740) is converted to the same weight of the chosen karat
  const assayed = metal === "gold" && typed && !typed.startsWith("-") ? assayWeight(typed, assay, karat) : null;
  const assayBad = metal === "gold" && assay.trim() !== "" && assayWeight("1", assay, karat) === null;
  const grams = assayed ?? typed;
  const weightError = positiveError(grams, weight);
  const fine = toFineness(fineness);
  const fineError = metal === "gold" ? null : finenessError(fine, fineness);
  const partyError = kind !== "stock" && !party ? ("gold.error.voucher.party_required" as const) : null;

  const add = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (weightError || fineError || partyError || assayBad || !grams) return;
    nextKey.current += 1;
    const line: Entry = { key: nextKey.current, weight: grams, note: note.trim() };
    if (metal === "gold") line.karat = karat;
    else {
      line.metal = metal;
      line.fineness = fine ?? undefined;
    }
    if (kind !== "stock") {
      line.party_id = party;
      line.side = kind;
    }
    setLines((all) => [...all, line]);
    setWeight("");
    setAssay("");
    setNote("");
    setTried(false);
    form.current?.querySelector<HTMLElement>("input,[role=combobox],button[aria-haspopup]")?.focus();
  };

  const submit = () => {
    if (save.isPending) return;
    if (lines.length === 0) return toast.add({ title: t("gold.error.voucher.no_lines"), type: "error" });
    const sent = lines.map((entry) => {
      const line: OpeningLine & { key?: number } = { ...entry };
      delete line.key;
      return line as OpeningLine;
    });
    save.mutate(
      { date: isoDate(date), lines: sent },
      {
        onSuccess: (r) => {
          toast.add({ title: t("gold.opening.saved", { number: r.number }), type: "success" });
          setPosted((all) => [{ number: r.number, date: isoDate(date), lines: sent }, ...all]);
          setLines([]);
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  const keys = (e: KeyboardEvent) => {
    if (matchKey(e.nativeEvent, "save")) {
      e.preventDefault();
      submit();
      return;
    }
    walkForm(e);
  };

  // in grams of the shop's reference karat (a setting; 21 unless changed)
  const refWeight = (l: Entry) => decStr(((Number(l.weight) * (l.karat ?? 0)) / refKarat).toFixed(3));
  const sideSum = (owed: boolean) =>
    lines.reduce(
      (sum, l) => (l.karat && (l.side === "we_owe") === owed ? decStr(decAdd(sum, refWeight(l))) : sum),
      decStr("0"),
    );
  const assets = sideSum(false);
  const liabilities = sideSum(true);
  const total = decStr(decSub(assets, liabilities));
  const what = (l: OpeningLine) =>
    l.karat
      ? `${g.grams(l.weight)} · ${g.karat(l.karat)}`
      : `${t(`gold.metal.${l.metal ?? "gold"}`)} · ${g.grams(l.weight)} · ${fmt.number(l.fineness ?? "0")}`;
  const who = (l: OpeningLine) =>
    l.party_id
      ? `${t(`gold.opening.kind.${l.side ?? "owes_us"}`)} · ${parties.find((p) => p.value === l.party_id)?.label ?? ""}`
      : t("gold.opening.kind.stock");

  return (
    <Screen title={t("gold.opening.title")} description={t("gold.opening.description")} testId="gold-opening">
      <form ref={form} onSubmit={add} onKeyDown={keys} noValidate className="grid gap-4 md:grid-cols-3">
        <LookupField
          autoFocus
          label={t("gold.opening.kind")}
          value={kind}
          onChange={(v) => {
            setKind(v as Kind);
            setTried(false);
          }}
          options={KINDS.map((k) => ({ value: k, label: t(`gold.opening.kind.${k}`) }))}
          testId="opening-gold-kind"
        />
        {kind !== "stock" ? (
          <>
            <LookupField
              example={t("gold.example.name")}
              label={t("gold.voucher.party")}
              value={party}
              onChange={setParty}
              options={parties}
              error={tried && partyError ? t(partyError) : null}
              required
              testId="opening-gold-party"
            />
            <QuickParty onCreated={setParty} />
          </>
        ) : null}
        <TextField
          example={t("gold.example.weight")}
          label={t("gold.tags.weight")}
          weigh
          entry="weight"
          value={weight}
          onChange={setWeight}
          dir="ltr"
          inputMode="decimal"
          error={tried && weightError ? t(weightError) : null}
          required
          testId="opening-gold-weight"
        />
        <MetalField
          value={metal}
          onChange={(m) => {
            setMetal(m);
            setFineness(m === "gold" ? "" : DEFAULT_FINENESS[m]);
          }}
          testId="opening-gold-metal"
        />
        {metal === "gold" ? (
          <LookupField
            example={t("gold.example.ayar")}
            label={t("gold.tags.karat")}
            value={String(karat)}
            onChange={(v) => setKarat(Number(v) as Karat)}
            options={KARATS.map((k) => ({ value: String(k), label: g.karatAssay(k) }))}
          />
        ) : (
          <TextField
            example={t("gold.example.fineness")}
            label={t("gold.metal.fineness")}
            entry="ayar"
            value={fineness}
            onChange={setFineness}
            dir="ltr"
            inputMode="decimal"
            error={tried && fineError ? t(fineError) : null}
            required
            testId="opening-gold-fineness"
          />
        )}
        {metal === "gold" ? (
          <TextField
            example={t("gold.example.ayar")}
            label={t("gold.counter.trade_assay")}
            entry="ayar"
            value={assay}
            onChange={setAssay}
            dir="ltr"
            inputMode="decimal"
            error={assayBad ? t("gold.error.assay") : null}
            hint={assayed ? t("gold.assay.equiv", { grams: g.grams(assayed), karat: g.karat(karat) }) : undefined}
            testId="opening-gold-assay"
          />
        ) : null}
        <TextField label={t("gold.voucher.note")} value={note} onChange={setNote} example={t("gold.example.note")} />
        <DateBox aria-label={t("gold.voucher.date")} value={date} onChange={setDate} />
        <div className="flex items-end">
          <Button type="submit" variant="outline" className="min-h-11 w-full" data-testid="opening-gold-add">
            <Plus aria-hidden />
            {t("gold.voucher.add_line")}
          </Button>
        </div>
      </form>

      {lines.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("gold.voucher.empty_lines")}</p>
      ) : (
        <ul
          className="divide-y rounded-lg border"
          aria-label={t("gold.voucher.lines")}
          data-testid="opening-gold-lines"
        >
          {lines.map((l) => (
            <li key={l.key} className="flex items-center gap-3 px-3 py-2">
              <span className="font-medium">{who(l)}</span>
              <span className="min-w-0 flex-1 text-sm tabular-nums">
                {[what(l), l.note || null].filter(Boolean).join(" · ")}
              </span>
              <Button
                size="icon"
                variant="ghost"
                aria-label={t("gold.voucher.remove_line")}
                onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))}
              >
                <Trash2 aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <GoldBalanceFooter debit={assets} credit={liabilities} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-semibold">
          {t("gold.opening.total_karat", { karat: g.karat(refKarat), grams: g.grams(total) })}
        </p>
        <Button onClick={submit} disabled={save.isPending || lines.length === 0} data-testid="opening-gold-save">
          <Save aria-hidden />
          {t("gold.opening.post")}
        </Button>
      </div>
      {posted.length > 0 ? (
        <section className="flex flex-col gap-2" data-testid="opening-gold-posted">
          <h2 className="text-sm font-semibold">{t("gold.opening.posted")}</h2>
          <ul className="divide-y rounded-lg border">
            {posted.map((p) =>
              p.lines.map((l, n) => (
                <li key={`${p.number}-${n}`} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                  <span className="font-medium tabular-nums">{p.number}</span>
                  <span className="text-muted-foreground tabular-nums">{fmt.day(p.date)}</span>
                  <span className="font-medium">{who(l)}</span>
                  <span className="min-w-0 flex-1 tabular-nums">
                    {[what(l), l.note || null].filter(Boolean).join(" · ")}
                  </span>
                </li>
              )),
            )}
          </ul>
        </section>
      ) : null}
    </Screen>
  );
}
