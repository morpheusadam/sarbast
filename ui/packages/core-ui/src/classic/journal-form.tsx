import { type Currency, intStr, isoDate, type JournalDraft, type JournalLineInput } from "@sarbast/client-core";
import { baseUnit, useT } from "@sarbast/i18n";
import { Button, FormField, NativeSelect, Textarea, useToast } from "@sarbast/ui-kit";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { baseEquivalent } from "../fx-math";
import { useCoreMutation, useCoreQuery, useErrorText, useMoney, useQuotedRates, workingDate } from "../lib";
import { contextOfKind, defaultAccountFor } from "../party-account";
import { DateBox, plainAmount, TextField, toMinor } from "../ui";
import { accountLabel, partyLabel } from "./books";
import { AutoField, CheckField, FormPage, Missing, useKept } from "./kit";
import { QuickPartyDialog } from "./quick-party";

type Side = "debit" | "credit";

interface Line {
  key: number;
  /** "a:<account>" or "p:<contact>". */
  who: string;
  /** The account a saved contact line already had. */
  kept?: string;
  side: Side;
  amount: string;
  memo: string;
}

const SIDES: readonly Side[] = ["debit", "credit"];
const TOTALS = [
  ["total_debit", (debit: bigint) => debit],
  ["total_credit", (_: bigint, credit: bigint) => credit],
  ["difference", (debit: bigint, credit: bigint) => (debit > credit ? debit - credit : credit - debit)],
] as const;
const blank = (key: number, side: Side): Line => ({ key, who: "", side, amount: "", memo: "" });

function lineOf(l: Partial<JournalLineInput>, key: number): Line {
  const side: Side = l.debit_minor && l.debit_minor !== "0" ? "debit" : "credit";
  const minor = l[`${side}_minor`];
  return {
    key,
    who: l.party_id ? `p:${l.party_id}` : l.account_id ? `a:${l.account_id}` : "",
    kept: l.account_id,
    side,
    amount: minor && minor !== "0" ? plainAmount({ unit: l.unit ?? baseUnit(), minor }) : "",
    memo: l.memo ?? "",
  };
}

export function ClassicJournalNew() {
  return <JournalForm />;
}

export function ClassicJournalEdit() {
  const { id } = useParams({ strict: false }) as { id?: string };
  const drafts = useCoreQuery("core.journal.draft_list", {});
  const draft = useKept(
    id,
    drafts.data?.find((d) => d.id === id),
  );
  return draft ? <JournalForm key={draft.id} draft={draft} /> : <Missing query={drafts} back="/journal" />;
}

function JournalForm({ draft }: { draft?: JournalDraft }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const money = useMoney();
  const navigate = useNavigate();
  const memoId = useId();
  // a line of the books names the chart account behind a bank, not the bank
  const banks = (useCoreQuery("core.money.accounts", {}).data ?? []).flatMap((b) =>
    b.ledger_id ? [{ ...b, id: b.ledger_id }] : [],
  );
  const accounts = useCoreQuery("core.account.list", {}).data ?? [];
  const parties = useCoreQuery("core.party.list", { kind: "all" }).data ?? [];
  const currencies = useCoreQuery("core.currency.list", {}).data ?? [];
  const preview = useCoreQuery("core.shop.next_number", { kind: "journal" }, !draft).data?.number;
  const save = useCoreMutation("core.journal.draft_save");
  const post = useCoreMutation("core.journal.post");
  const [date, setDate] = useState<string>(draft?.date ?? workingDate());
  const [memo, setMemo] = useState(draft?.memo ?? "");
  const [lines, setLines] = useState<Line[]>(
    () => draft?.lines.map((l, i) => lineOf(l, i + 1)) ?? [blank(1, "debit"), blank(2, "credit")],
  );
  const [rates, setRates] = useState<Record<string, string>>(() =>
    Object.fromEntries((draft?.lines ?? []).flatMap((l) => (l.unit && l.rate ? [[l.unit, l.rate]] : []))),
  );
  const [doPost, setPost] = useState(false);
  const [tried, setTried] = useState(false);
  const [quickFor, setQuickFor] = useState<number | null>(null);

  const foreign = currencies.filter((c) => c.active && c.code !== baseUnit());
  const table = useQuotedRates(
    foreign.map((c) => c.code),
    isoDate(date),
  ).rows;
  const rateOf = (unit: string) => (rates[unit] ?? table.find((r) => r.code === unit)?.rate ?? "").replace(",", ".");
  const unitOf = (who: string) => banks.find((b) => `a:${b.id}` === who)?.balance.unit ?? baseUnit();
  const used = new Set(lines.map((l) => unitOf(l.who)));
  // the dollar rate is always there, as in the old form; other currencies only when a line needs one
  const main = foreign.find((c) => c.code === "USD") ?? foreign[0];
  const rateFields = foreign.filter((c) => c === main || used.has(c.code));
  const currencyName = (code: string) => currencies.find((c: Currency) => c.code === code)?.name ?? code;

  const minorOf = (l: Line) => (l.amount.trim() ? toMinor(l.amount, unitOf(l.who)) : null);
  const baseOf = (l: Line): bigint | null => {
    const minor = minorOf(l);
    if (!minor) return null;
    const unit = unitOf(l.who);
    return unit === baseUnit() ? BigInt(minor) : baseEquivalent(BigInt(minor), unit, rateOf(unit), baseUnit());
  };
  // one currency on every line is totalled in that currency, a mix in the base one
  const oneUnit = used.size === 1 ? [...used][0] : undefined;
  const sum = (side: Side) =>
    lines
      .filter((l) => l.side === side)
      .reduce((s, l) => s + ((oneUnit ? BigInt(minorOf(l) ?? "0") : baseOf(l)) ?? 0n), 0n);
  const debit = sum("debit");
  const credit = sum("credit");
  const shown = (v: bigint) => money.full({ unit: oneUnit ?? baseUnit(), minor: intStr(String(v)) });

  const set = (key: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const accountOf = (l: Line): string | null => {
    if (l.who.startsWith("a:")) return l.who.slice(2);
    const party = parties.find((p) => `p:${p.id}` === l.who);
    return l.kept ?? defaultAccountFor(contextOfKind(party?.kind), accounts);
  };

  const problem = (): string | null => {
    if (lines.length < 2) return t("core.classic.books.err_lines");
    if (lines.some((l) => !l.who || !accountOf(l))) return t("core.classic.books.err_who");
    if (lines.some((l) => BigInt(minorOf(l) ?? "0") <= 0n)) return t("core.classic.books.err_amount");
    if ([...used].some((u) => u !== baseUnit() && !Number(rateOf(u))))
      return t("core.classic.books.err_rate", { base: currencyName(baseUnit()) });
    const total = (side: Side) => lines.filter((l) => l.side === side).reduce((s, l) => s + (baseOf(l) ?? 0n), 0n);
    return total("debit") === total("credit") ? null : t("core.classic.books.err_balance");
  };

  const wire = (l: Line): JournalLineInput => {
    const unit = unitOf(l.who);
    const minor = minorOf(l) ?? intStr("0");
    return {
      account_id: accountOf(l) ?? "",
      ...(l.who.startsWith("p:") ? { party_id: l.who.slice(2) } : {}),
      debit_minor: l.side === "debit" ? minor : intStr("0"),
      credit_minor: l.side === "credit" ? minor : intStr("0"),
      ...(unit === baseUnit() ? {} : { unit, rate: rateOf(unit) }),
      ...(l.memo.trim() ? { memo: l.memo.trim() } : {}),
    };
  };

  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  const done = (id: string, message: string) => {
    toast.add({ title: message, type: "success" });
    void navigate({ to: `/journal/${id}` });
  };
  const submit = () => {
    setTried(true);
    const wrong = problem();
    if (wrong) {
      toast.add({ title: wrong, type: "error" });
      return;
    }
    if (save.isPending || post.isPending) return;
    const entry = { date: isoDate(date), memo: memo.trim(), lines: lines.map(wire) };
    if (doPost)
      post.mutate(entry, {
        onSuccess: (made) => done(made.id, t("core.classic.books.posted")),
        onError: fail,
      });
    else
      save.mutate(
        { ...(draft ? { id: draft.id, version: draft.version } : {}), ...entry },
        {
          onSuccess: (made) =>
            done(made.id, t(draft ? "core.classic.books.updated" : "core.classic.books.saved_draft")),
          onError: fail,
        },
      );
  };

  const groups = [
    { label: t("core.classic.books.banks"), of: banks.filter((b) => b.class === "asset") },
    {
      label: t("core.classic.books.accounts"),
      of: banks.filter((b) => b.class !== "asset" && b.class !== "expense"),
    },
    { label: t("core.classic.books.expenses"), of: banks.filter((b) => b.class === "expense") },
  ]
    .map((g) => ({ label: g.label, options: g.of.map((a) => ({ value: `a:${a.id}`, label: accountLabel(a) })) }))
    .concat({
      label: t("core.classic.books.customers"),
      options: parties.map((p) => ({ value: `p:${p.id}`, label: partyLabel(p) })),
    })
    .filter((g) => g.options.length > 0);
  // a draft written on the full screen may name an account the list above does not offer
  const extra = (who: string) =>
    who && !groups.some((g) => g.options.some((o) => o.value === who))
      ? accounts.find((a) => `a:${a.id}` === who)
      : undefined;

  return (
    <FormPage
      title={t(draft ? "core.classic.books.edit_title" : "core.classic.books.new_title")}
      submitLabel={t(draft ? "core.classic.books.update" : "core.classic.books.save")}
      cancelTo={draft ? `/journal/${draft.id}` : "/journal"}
      pending={save.isPending || post.isPending}
      onSubmit={submit}
      testId="journal-form"
    >
      <AutoField
        label={t("core.classic.books.number")}
        value={draft ? "—" : preview}
        hint={t("core.classic.auto_hint")}
      />
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the date input is inside the label */}
      <label className="flex flex-col gap-1.5 text-small font-medium">
        {`${t("core.classic.books.entry_date")} *`}
        <DateBox value={date} onChange={setDate} />
      </label>
      {rateFields.map((c) => (
        <TextField
          key={c.code}
          label={t("core.classic.books.rate", {
            unit: currencyName(c.code),
            base: currencyName(baseUnit()),
          })}
          value={rates[c.code] ?? table.find((r) => r.code === c.code)?.rate ?? ""}
          onChange={(v) => setRates((r) => ({ ...r, [c.code]: v }))}
          dir="ltr"
          inputMode="decimal"
          hint={t("core.classic.books.rate_hint")}
          noExample
        />
      ))}
      <FormField label={t("core.classic.books.memo_doc")} htmlFor={memoId}>
        <Textarea id={memoId} rows={3} value={memo} onChange={(e) => setMemo(e.target.value)} />
      </FormField>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">{t(draft ? "core.classic.books.lines_short" : "core.classic.books.lines")}</h2>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setLines((ls) => [...ls, blank(Math.max(0, ...ls.map((l) => l.key)) + 1, "debit")])}
        >
          <Plus aria-hidden="true" />
          {t("core.classic.books.add_line")}
        </Button>
      </div>
      {lines.map((l, i) => (
        <LineFields
          key={l.key}
          index={i}
          line={l}
          groups={groups}
          extra={extra(l.who)}
          tried={tried}
          onChange={(patch) => set(l.key, patch)}
          onRemove={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
          onQuick={() => setQuickFor(l.key)}
        />
      ))}
      <dl className="grid gap-2 rounded-lg border p-3 sm:grid-cols-3" data-testid="journal-totals">
        {TOTALS.map(([key, value]) => (
          <div key={key}>
            <dt className="text-caption text-muted-foreground">{t(`core.classic.books.${key}`)}</dt>
            <dd className="font-medium tabular-nums">{shown(value(debit, credit))}</dd>
          </div>
        ))}
      </dl>
      {draft ? null : <CheckField label={t("core.classic.books.post_now")} checked={doPost} onChange={setPost} />}
      <QuickPartyDialog
        open={quickFor !== null}
        onOpenChange={(open) => !open && setQuickFor(null)}
        onCreated={(party) => {
          if (quickFor !== null) set(quickFor, { who: `p:${party.id}`, kept: undefined });
        }}
      />
    </FormPage>
  );
}

function LineFields({
  index,
  line,
  groups,
  extra,
  tried,
  onChange,
  onRemove,
  onQuick,
}: {
  index: number;
  line: Line;
  groups: { label: string; options: { value: string; label: string }[] }[];
  extra?: { id: string; code: string; name: string };
  tried: boolean;
  onChange: (patch: Partial<Line>) => void;
  onRemove: () => void;
  onQuick: () => void;
}) {
  const t = useT();
  const id = useId();
  const required = t("core.validation.required");
  return (
    <fieldset className="flex flex-col gap-3 rounded-lg border p-3" data-testid={`journal-line-${index}`}>
      <div className="grid items-start gap-3 md:grid-cols-[2fr_1fr_1fr_auto]">
        <div className="flex flex-col gap-1">
          <FormField
            label={t("core.classic.books.who")}
            htmlFor={`${id}-who`}
            required
            error={tried && !line.who ? required : null}
          >
            <NativeSelect
              id={`${id}-who`}
              value={line.who}
              onChange={(e) => onChange({ who: e.target.value, kept: undefined })}
            >
              <option value="">{t("core.classic.books.choose_who")}</option>
              {extra ? <option value={`a:${extra.id}`}>{`${extra.code} - ${extra.name}`}</option> : null}
              {groups.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </NativeSelect>
          </FormField>
          <Button type="button" variant="link" size="sm" className="self-start" onClick={onQuick}>
            {`+ ${t("core.classic.people.quick_title")}`}
          </Button>
        </div>
        <FormField label={t("core.classic.kind")} htmlFor={`${id}-side`} required>
          <NativeSelect
            id={`${id}-side`}
            value={line.side}
            onChange={(e) => onChange({ side: e.target.value as Side })}
          >
            {SIDES.map((s) => (
              <option key={s} value={s}>
                {t(`core.classic.books.${s}`)}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <TextField
          label={t("core.classic.amount")}
          value={line.amount}
          onChange={(amount) => onChange({ amount })}
          required
          dir="ltr"
          inputMode="decimal"
          noExample
          error={tried && !line.amount.trim() ? required : null}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="mt-6 text-destructive"
          aria-label={t("core.classic.delete")}
          onClick={onRemove}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </div>
      <FormField label={t("core.classic.books.line_memo")} htmlFor={`${id}-memo`}>
        <Textarea id={`${id}-memo`} rows={2} value={line.memo} onChange={(e) => onChange({ memo: e.target.value })} />
      </FormField>
    </fieldset>
  );
}
