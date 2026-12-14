import { type Cheque, intStr, isoDate, type Money } from "@sarbast/client-core";
import { baseUnit, currencyScale, dirOf, isMessageKey, useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  PrintPortal,
  useToast,
} from "@sarbast/ui-kit";
import { numberToWords, weightedDate } from "@sotun/kit";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { todayIso, useCoreMutation, useCoreQuery, useDynamicT, useErrorText, useFieldErrors, useMoney, workingDate } from "../lib";
import { useCompanyPrintGate } from "../print-lock";
import { FormDialog, SelectField, TextField, toMinor } from "../ui";
import { QuickParty } from "./quick-party";

/** Spend a received cheque: pick who gets it. */
export function EndorseDialog({ cheque, onClose }: { cheque: Cheque; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const parties = useCoreQuery("core.party.list", { kind: "all" });
  const save = useCoreMutation("core.cheque.endorse");
  const errors = useFieldErrors(save.error);
  const [party, setParty] = useState("");
  const [date, setDate] = useState<string>(workingDate());
  const [missing, setMissing] = useState(false);
  const options = (parties.data ?? [])
    .filter((p) => p.name !== cheque.party_name)
    .map((p) => ({ value: p.id, label: p.name }));

  const submit = () => {
    setMissing(!party);
    if (!party) return;
    save.mutate(
      { id: cheque.id, party_id: party, date: isoDate(date || todayIso()) },
      {
        onSuccess: () => {
          toast.add({
            title: t("core.cheque.status_toast", { number: cheque.number, status: t("core.cheque.status.endorsed") }),
          });
          onClose();
        },
      },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("core.cheque.endorse.title", { number: cheque.number })}
      description={t("core.cheque.endorse.description")}
      submitLabel={t("core.cheque.endorse.submit")}
      pending={save.isPending}
      onSubmit={submit}
      testId="cheque-endorse"
    >
      <SelectField
        label={t("core.cheque.endorse.to")}
        value={party}
        onChange={setParty}
        options={options}
        placeholder="—"
        error={missing && !party ? t("core.validation.required") : errors.party_id}
        required
        testId="cheque-endorse-party"
      />
      <QuickParty onCreated={setParty} />
      <TextField label={t("core.invoice.date")} value={date} onChange={setDate} type="date" error={errors.date} />
      {save.error ? (
        <p role="alert" className="text-small text-destructive">
          {errorText(save.error)}
        </p>
      ) : null}
    </FormDialog>
  );
}

interface Line {
  key: number;
  amount: string;
  date: string;
}

const AVERAGE_KEY = "sarbast.cheque.averages";

interface SavedAverage {
  name: string;
  ids: string[];
  lines: { amount: string; date: string }[];
}

function readAverages(): SavedAverage[] {
  try {
    const all = JSON.parse(localStorage.getItem(AVERAGE_KEY) ?? "[]") as SavedAverage[];
    return Array.isArray(all) ? all : [];
  } catch {
    return [];
  }
}

/** Due-date averaging over ticked cheques and typed lines. Named sets are kept on this device. */
export function AverageDialog({ cheques, onClose }: { cheques: readonly Cheque[]; onClose: () => void }) {
  const t = useT();
  const fmt = useFormat();
  const locale = useLocale();
  const money = useMoney();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [lines, setLines] = useState<Line[]>([]);
  const [name, setName] = useState("");
  const [saved, setSaved] = useState<SavedAverage[]>(readAverages);
  const unit = cheques[0]?.amount.unit ?? baseUnit();
  const result = weightedDate([
    ...cheques.filter((c) => ticked.has(c.id)).map((c) => ({ amount: c.amount.minor, date: c.due_date })),
    ...lines.flatMap((l) => {
      const amount = toMinor(l.amount, unit);
      return amount === null || !l.date ? [] : [{ amount, date: l.date }];
    }),
  ]);
  const days = result ? Math.round((Date.parse(result.date) - Date.parse(todayIso())) / 86_400_000) : 0;
  const total: Money = { unit, minor: intStr(String(result?.total ?? 0n)) };
  const change = (key: number, patch: Partial<Line>) =>
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const keep = (next: SavedAverage[]) => {
    setSaved(next);
    try {
      localStorage.setItem(AVERAGE_KEY, JSON.stringify(next));
    } catch {
      // storage full or blocked: the list stays in memory for this session
    }
  };
  const saveSet = () => {
    const title = name.trim();
    if (!title || !result) return;
    const entry = { name: title, ids: [...ticked], lines: lines.map(({ amount, date }) => ({ amount, date })) };
    keep([...saved.filter((x) => x.name !== title), entry]);
    setName("");
  };
  const loadSet = (set: SavedAverage) => {
    const open = new Set(cheques.map((c) => c.id));
    setTicked(new Set(set.ids.filter((id) => open.has(id))));
    setLines(set.lines.map((l, i) => ({ key: i + 1, ...l })));
  };
  const toggle = (id: string) =>
    setTicked((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        dir={dirOf(locale)}
        closeLabel={t("kit.close")}
        className="max-h-[90dvh] overflow-y-auto md:max-w-2xl"
        data-testid="cheque-average-dialog"
      >
        <DialogHeader>
          <DialogTitle>{t("core.cheque.average.button")}</DialogTitle>
          <DialogDescription>{t("core.cheque.average.description")}</DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col">
          {cheques.map((c) => (
            <li key={c.id}>
              <label className="flex min-h-11 items-center gap-3 border-b py-1">
                <Checkbox checked={ticked.has(c.id)} onCheckedChange={() => toggle(c.id)} />
                <bdi dir="ltr">{c.number}</bdi>
                <span className="min-w-0 flex-1 truncate">{c.party_name}</span>
                <span>{fmt.date(c.due_date)}</span>
                <span className="font-medium">{money.amount(c.amount)}</span>
              </label>
            </li>
          ))}
        </ul>
        {lines.map((l, i) => (
          <div key={l.key} className="flex items-end gap-2">
            <TextField
              label={t("core.money.amount")}
              value={l.amount}
              onChange={(amount) => change(l.key, { amount })}
              inputMode="decimal"
              className="flex-1"
              testId="average-amount"
              autoFocus
            />
            <TextField
              label={t("core.invoice.due_date")}
              value={l.date}
              onChange={(date) => change(l.key, { date })}
              type="date"
              testId="average-date"
            />
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("core.cheque.average.remove", { count: i + 1 })}
              onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))}
            >
              <X aria-hidden />
            </Button>
          </div>
        ))}
        <Button
          variant="outline"
          className="self-start"
          onClick={() => setLines((all) => [...all, { key: (all.at(-1)?.key ?? 0) + 1, amount: "", date: todayIso() }])}
        >
          <Plus aria-hidden />
          {t("core.cheque.average.add")}
        </Button>
        <output className="flex flex-col gap-1 rounded-md bg-muted p-3" data-testid="average-result">
          {result ? (
            <>
              <span className="text-h3 font-bold">
                {t("core.cheque.average.result")}: {fmt.date(isoDate(result.date))}
              </span>
              <span>{t("core.cheque.average.days", { count: days })}</span>
              <span>
                {t("core.cheque.average.total")}: {money.full(total)}
              </span>
            </>
          ) : (
            t("core.cheque.average.empty")
          )}
        </output>
        <div className="flex items-end gap-2">
          <TextField
            label={t("core.cheque.average.save_name")}
            value={name}
            onChange={setName}
            className="flex-1"
            testId="average-name"
          />
          <Button variant="outline" disabled={!result || !name.trim()} onClick={saveSet} data-testid="average-save">
            {t("core.common.save")}
          </Button>
        </div>
        {saved.length > 0 ? (
          <ul className="flex flex-col" data-testid="average-saved">
            {saved.map((set) => (
              <li key={set.name} className="flex min-h-11 items-center gap-2 border-b py-1">
                <span className="min-w-0 flex-1 truncate font-medium">{set.name}</span>
                <Button variant="outline" size="sm" onClick={() => loadSet(set)}>
                  {t("core.cheque.average.load")}
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("core.cheque.average.delete_saved", { name: set.name })}
                  onClick={() => keep(saved.filter((x) => x.name !== set.name))}
                >
                  <X aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

const SHIFT_KEY = "sarbast.cheque.shift";
const PAGE_RULE = "@page { margin: 0; }";

function readShift(): { x: string; y: string } {
  try {
    const saved = JSON.parse(localStorage.getItem(SHIFT_KEY) ?? "{}") as { x?: string; y?: string };
    return { x: saved.x ?? "0", y: saved.y ?? "0" };
  } catch {
    return { x: "0", y: "0" };
  }
}

const mm = (text: string) => {
  const n = Number(text);
  return Number.isFinite(n) ? n : 0;
};

/** Fill a cheque leaf (about 170 x 80 mm): date, payee, amount in words and in digits. */
export function ChequePrintDialog({ cheque, onClose }: { cheque: Cheque; onClose: () => void }) {
  const t = useT();
  const td = useDynamicT();
  const fmt = useFormat();
  const locale = useLocale();
  const money = useMoney();
  const askPrint = useCompanyPrintGate();
  const [payee, setPayee] = useState(cheque.party_name);
  const [shift, setShift] = useState(readShift);
  const { unit, minor } = cheque.amount;
  const wordsLocale =
    locale === "en" || locale === "ar" || locale === "tr" || locale === "fr" ? "en" : locale === "ckb" ? "ckb" : "fa";
  const currencyKey = `core.cheque.print.currency_${unit.toLowerCase()}`;
  const currency = isMessageKey(currencyKey) ? td(currencyKey) : unit;
  const scale = 10n ** BigInt(currencyScale(unit));
  const value = BigInt(minor);
  const cents = value % scale;
  const words = [
    numberToWords(value / scale, wordsLocale),
    cents ? `${wordsLocale === "en" ? "and" : "و"} ${fmt.number(String(cents))}/${fmt.number("100")}` : "",
    currency,
  ]
    .filter(Boolean)
    .join(" ");

  const move = (patch: Partial<typeof shift>) => {
    const next = { ...shift, ...patch };
    setShift(next);
    localStorage.setItem(SHIFT_KEY, JSON.stringify(next));
  };

  const leaf = (
    <div
      dir={dirOf(locale)}
      className="relative h-[80mm] w-[170mm] text-[11pt] text-black"
      style={{ transform: `translate(${mm(shift.x)}mm, ${mm(shift.y)}mm)` }}
    >
      <span className="absolute top-[10mm] end-[12mm]">{fmt.date(cheque.due_date)}</span>
      <span className="absolute top-[28mm] start-[28mm]">{payee}</span>
      <span className="absolute top-[40mm] start-[28mm] w-[130mm] leading-[8mm]">{words}</span>
      <bdi className="absolute top-[58mm] end-[16mm] font-bold">{money.amount(cheque.amount)}</bdi>
    </div>
  );

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("core.cheque.print.title", { number: cheque.number })}
      description={t("core.cheque.print.description")}
      submitLabel={t("core.cheque.print.submit")}
      onSubmit={() => askPrint(() => window.print())}
      testId="cheque-print"
      wide
    >
      <TextField label={t("core.cheque.print.payee")} value={payee} onChange={setPayee} autoFocus />
      <div className="grid grid-cols-2 gap-3">
        <TextField label={t("core.cheque.print.shift_x")} value={shift.x} onChange={(x) => move({ x })} dir="ltr" />
        <TextField label={t("core.cheque.print.shift_y")} value={shift.y} onChange={(y) => move({ y })} dir="ltr" />
      </div>
      <p className="text-small">
        {t("core.cheque.print.words")}: <strong data-testid="cheque-words">{words}</strong>
      </p>
      <PrintPortal>
        <style>{PAGE_RULE}</style>
        {leaf}
      </PrintPortal>
    </FormDialog>
  );
}
