import type { CashBoxDay, IntStr } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, Input, QueryState, useToast } from "@sarbast/ui-kit";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useMoney } from "../lib";
import { amountError, plainAmount, Screen, TextField, toMinor } from "../ui";

/** Count the notes of the base currency and put their sum in the counted field. */
function Notes({ unit, notes, onSum }: { unit: string; notes: readonly IntStr[]; onSum: (minor: bigint) => void }) {
  const t = useT();
  const fmt = useFormat();
  const [counts, setCounts] = useState<Record<string, string>>({});
  const change = (note: string, text: string) => {
    const next = { ...counts, [note]: text };
    setCounts(next);
    onSum(notes.reduce((s, n) => s + BigInt(n) * BigInt(toMinor(next[n] || "0", "IQD") ?? "0"), 0n));
  };
  return (
    <details className="rounded-lg border p-3">
      <summary className="min-h-touch cursor-pointer text-small font-medium">{t("core.cash.count_notes")}</summary>
      <div className="grid grid-cols-2 gap-2 pt-2 md:grid-cols-4" data-testid="cashcount-lines">
        {notes.map((n) => (
          <label key={n} className="flex flex-col gap-1 text-caption text-muted-foreground">
            <bdi dir="ltr">{fmt.number(Number(plainAmount({ unit, minor: n })))}</bdi>
            <Input
              inputMode="numeric"
              dir="ltr"
              className="h-11 text-end"
              value={counts[n] ?? ""}
              onChange={(e) => change(n, e.target.value)}
              data-testid={`cash-den-${n}`}
            />
          </label>
        ))}
      </div>
    </details>
  );
}

function Box({ box }: { box: CashBoxDay }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const errorText = useErrorText();
  const save = useCoreMutation("core.cashcount.save");
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const problem = counted.trim() ? amountError(counted, box.unit, true) : null;
  const minor = counted.trim() && !problem ? toMinor(counted, box.unit) : null;
  // the expected money is told only after the drawer is counted, so the count is not led by it
  const difference = minor === null ? null : BigInt(minor) - BigInt(box.expected.minor);
  const lines = ["opening", "received", "paid"] as const;

  const submit = () => {
    setTried(true);
    if (minor === null) return;
    save.mutate(
      { counted_minor: minor, note: note.trim(), account_id: box.account_id },
      {
        onSuccess: (r) => {
          setCounted("");
          setNote("");
          setTried(false);
          toast.add({ title: t("core.cashcount.saved_toast", { number: r.number }), type: "success" });
        },
      },
    );
  };

  return (
    <section className="flex flex-col gap-3 rounded-xl border bg-card p-4" data-testid="cash-box">
      <h2 className="text-h3 font-bold">{box.name}</h2>
      <dl className="flex flex-col gap-1 md:grid md:grid-cols-3 md:gap-2">
        {lines.map((k) => (
          <div key={k} className="flex min-w-0 items-baseline justify-between gap-2 md:block">
            <dt className="text-caption text-muted-foreground">{t(`core.cash.${k}`)}</dt>
            <dd className="font-semibold break-words" data-testid={`cash-${k}`}>
              {money.full(box[k])}
            </dd>
          </div>
        ))}
      </dl>
      {box.denominations.length ? (
        <Notes
          unit={box.unit}
          notes={box.denominations}
          onSum={(sum) => setCounted(plainAmount({ unit: box.unit, minor: String(sum) }))}
        />
      ) : null}
      <TextField
        label={t("core.cash.counted")}
        value={counted}
        onChange={setCounted}
        inputMode="decimal"
        entry="money"
        error={problem ? t(problem) : tried && minor === null ? t("core.validation.required") : undefined}
        testId="cashcount-total"
      />
      {difference === null ? null : (
        <div className="flex flex-col gap-1 rounded-lg bg-muted/50 p-3 text-small" data-testid="cashcount-diff">
          <span>
            {t("core.cash.expected")}: <strong>{money.full(box.expected)}</strong>
          </span>
          <span className={difference === 0n ? "text-profit" : "text-loss"}>
            {t(difference === 0n ? "core.cash.right" : difference < 0n ? "core.cash.short" : "core.cash.over", {
              amount: money.full({
                unit: box.unit as CashBoxDay["expected"]["unit"],
                minor: String(difference < 0n ? -difference : difference) as IntStr,
              }),
            })}
          </span>
        </div>
      )}
      {difference !== null && difference !== 0n ? (
        <TextField label={t("core.cash.note")} value={note} onChange={setNote} testId="cashcount-note" />
      ) : null}
      {save.error ? (
        <p role="alert" className="text-small text-destructive">
          {errorText(save.error)}
        </p>
      ) : null}
      <Button className="self-start" onClick={submit} disabled={save.isPending} data-testid="cashcount-save">
        {t("core.cash.save")}
      </Button>
      {box.last ? (
        <p className="text-caption text-muted-foreground" data-testid="cash-last">
          {t("core.cash.last", {
            date: fmt.date(box.last.date),
            counted: money.full(box.last.counted),
            difference: money.full(box.last.difference),
          })}
        </p>
      ) : null}
    </section>
  );
}

/** The end of the shop's day: what should be in each drawer, what is, and the difference booked. */
export function CashDayScreen() {
  const t = useT();
  const errorText = useErrorText();
  const day = useCoreQuery("core.cashcount.day", {});
  return (
    <Screen title={t("core.cash.title")} description={t("core.cash.description")} testId="cash-day">
      <QueryState
        pending={day.isPending}
        error={day.error ? errorText(day.error) : null}
        onRetry={() => day.refetch()}
        rows={4}
      >
        <div className="grid gap-4 xl:grid-cols-2">
          {(day.data?.boxes ?? []).map((box) => (
            <Box key={box.account_id} box={box} />
          ))}
        </div>
      </QueryState>
    </Screen>
  );
}
