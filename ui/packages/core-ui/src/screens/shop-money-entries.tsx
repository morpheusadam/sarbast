import { type DocumentRow, isoDate, type MoneyAccount } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { useState } from "react";
import { FxRateBlock, NO_FX, type FxState } from "../fx";
import { baseEquivalent } from "../fx-math";
import { todayIso, useCoreMutation, useCoreQuery, useErrorText, useMoney, workingDate } from "../lib";
import { amountError, FormDialog, Panel, SelectField, TextField, toMinor } from "../ui";

type Kind = "opening" | "capital_in" | "capital_out";
const MEMO = {
  opening: "core.shop.opening.memo",
  capital_in: "core.shop.owner.memo_in",
  capital_out: "core.shop.owner.memo_out",
} as const;

/** One amount into or out of one drawer or bank account, against the owner's capital. */
function useMoneyEntry(account: MoneyAccount | undefined, kind: Kind) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const post = useCoreMutation("core.opening.post");
  const [amount, setAmount] = useState("");
  const [fx, setFx] = useState<FxState>(NO_FX);
  const [problem, setProblem] = useState<ReturnType<typeof amountError>>(null);
  const code = account?.balance.unit ?? baseUnit();
  const foreign = code !== baseUnit();

  const save = (done?: () => void) => {
    if (!account || post.isPending) return;
    const bad = amountError(amount, code) ?? (foreign && !fx.rate ? "core.error.money.rate_missing" : null);
    setProblem(bad);
    const minor = bad ? null : toMinor(amount, code);
    if (minor === null) return;
    const worth = foreign ? baseEquivalent(BigInt(minor), code, fx.rate, baseUnit()) : null;
    post.mutate(
      {
        date: isoDate(todayIso()),
        memo: t(MEMO[kind], { name: account.name }),
        kind,
        lines: [
          {
            account_id: account.id,
            amount_minor: minor,
            ...(worth === null ? {} : { base_minor: String(worth) as typeof minor }),
          },
        ],
      },
      {
        onSuccess: () => {
          setAmount("");
          toast.add({ title: t("core.shop.opening.saved"), type: "success" });
          done?.();
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };
  return { amount, setAmount, fx, setFx, problem, code, foreign, save, pending: post.isPending };
}

function AmountField({ entry, label }: { entry: ReturnType<typeof useMoneyEntry>; label: string }) {
  const t = useT();
  const fmt = useFormat();
  return (
    <TextField
      className="min-w-0 grow"
      label={`${label} (${fmt.currency(entry.code)})`}
      value={entry.amount}
      onChange={entry.setAmount}
      inputMode="decimal"
      entry="money"
      error={entry.problem ? t(entry.problem) : undefined}
      testId="shop-opening-amount"
    />
  );
}

function Rate({ entry }: { entry: ReturnType<typeof useMoneyEntry> }) {
  return entry.foreign && entry.amount.trim() ? (
    <FxRateBlock
      unit={entry.code}
      date={isoDate(todayIso())}
      amount={entry.amount}
      value={entry.fx}
      onChange={entry.setFx}
    />
  ) : null;
}

/** The first-day box of one account. */
export function OpeningBox({ account }: { account: MoneyAccount }) {
  const t = useT();
  const money = useMoney();
  const entry = useMoneyEntry(account, "opening");
  return (
    <Panel testId="shop-opening-box">
      <form
        className="flex flex-col gap-3"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          entry.save();
        }}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="font-semibold">{account.name}</p>
          <p className="text-small text-muted-foreground" data-testid="shop-opening-now">
            {t("core.shop.opening.now", { amount: money.full(account.balance) })}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <AmountField entry={entry} label={t("core.shop.opening.amount")} />
          <Button type="submit" className="min-h-11" disabled={entry.pending} data-testid="shop-opening-save">
            {t("core.common.save")}
          </Button>
        </div>
        <Rate entry={entry} />
      </form>
    </Panel>
  );
}

const WAYS = ["capital_out", "capital_in"] as const;

/** The owner took money home or put some in: not an expense, so the profit stays right. */
export function OwnerMoneyDialog({ accounts, onClose }: { accounts: readonly MoneyAccount[]; onClose: () => void }) {
  const t = useT();
  const [kind, setKind] = useState<"capital_out" | "capital_in">("capital_out");
  const [picked, setPicked] = useState("");
  const account = accounts.find((a) => a.id === picked) ?? accounts[0];
  const entry = useMoneyEntry(account, kind);
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("core.shop.owner.title")}
      description={t("core.shop.owner.hint")}
      submitLabel={t("core.common.save")}
      pending={entry.pending}
      onSubmit={() => entry.save(onClose)}
      testId="owner-money"
    >
      <div className="flex flex-wrap gap-2">
        {WAYS.map((k) => (
          <Button
            key={k}
            type="button"
            className="min-h-11 grow"
            variant={kind === k ? "default" : "outline"}
            aria-pressed={kind === k}
            onClick={() => setKind(k)}
            data-testid={`owner-money-${k}`}
          >
            {t(k === "capital_out" ? "core.shop.owner.out" : "core.shop.owner.in")}
          </Button>
        ))}
      </div>
      <SelectField
        label={t("core.shop.owner.account")}
        value={account?.id ?? ""}
        onChange={setPicked}
        options={accounts.map((a) => ({ value: a.id, label: a.name }))}
        testId="owner-money-account"
      />
      <AmountField entry={entry} label={t("core.money.amount")} />
      <Rate entry={entry} />
      <MoneyEntries />
    </FormDialog>
  );
}

/** What was entered as first-day or owner money, each with a way to take it back. */
export function MoneyEntries() {
  const t = useT();
  const rows = useCoreQuery("core.document.list", { opening: true }).data ?? [];
  if (rows.length === 0) return null;
  return (
    <div className="flex flex-col gap-2" data-testid="money-entries">
      <p className="font-semibold">{t("core.shop.entries.title")}</p>
      <ul className="flex flex-col divide-y">
        {rows.map((r) => (
          <Entry key={r.id} row={r} />
        ))}
      </ul>
    </div>
  );
}

function Entry({ row }: { row: DocumentRow }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const errorText = useErrorText();
  const reverse = useCoreMutation("core.journal.reverse");
  const [sure, setSure] = useState(false);
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid="money-entry">
      <span className="min-w-0">
        <span className="block">{row.memo || row.party_name}</span>
        <span className="block text-caption text-muted-foreground">
          {fmt.date(row.date)} · {money.full(row.amount)}
        </span>
      </span>
      {row.status === "void" || row.reversed_by ? (
        <span className="text-small text-muted-foreground">{t("core.shop.entries.undone")}</span>
      ) : row.reversible ? (
        <Button
          type="button"
          variant={sure ? "destructive" : "ghost"}
          className="min-h-11"
          disabled={reverse.isPending}
          onClick={() =>
            sure
              ? reverse.mutate(
                  { entry_id: row.id, date: workingDate() },
                  { onError: (e) => toast.add({ title: errorText(e), type: "error" }) },
                )
              : setSure(true)
          }
          data-testid="money-entry-undo"
        >
          {t(sure ? "core.shop.entries.confirm" : "core.shop.entries.undo")}
        </Button>
      ) : null}
    </li>
  );
}
