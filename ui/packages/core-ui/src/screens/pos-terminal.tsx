import { isoDate, type IsoDate, type PosAttempt } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { useEffect, useRef, useState } from "react";
import { iqdOf, useCoreMutation, useCoreQuery, useErrorText, workingDate } from "../lib";
import { CurrencyChip } from "../fx";
import { amountError, Panel, Screen, SelectField, TextField, toMinor } from "../ui";

const ADAPTERS = ["fake", "sadad", "behpardakht", "pec"] as const;
const LINKS = ["lan", "serial", "none"] as const;
const POLL_MS = 600;

/** The card terminal block of the receipt dialog: charge, wait for the terminal, post only when approved (G2). */
export function PosPayBlock({
  party,
  invoice,
  date,
  defaultAmount,
  onApproved,
}: {
  party: string;
  invoice?: string;
  date: string;
  defaultAmount: string;
  onApproved: (attempt: PosAttempt, terminalLabel: string, accountName: string) => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const terminals = useCoreQuery("core.pos.terminals", {});
  const accounts = useCoreQuery("core.money.accounts", {});
  const charge = useCoreMutation("core.pos.charge");
  const poll = useCoreMutation("core.pos.poll");
  const cancel = useCoreMutation("core.pos.cancel");
  const allActive = (terminals.data ?? []).filter((x) => x.active);
  // G-A25: a terminal's account has one currency; the chip narrows the terminals to it.
  const unitOf = (x: { cash_account_id: string | null }) =>
    (accounts.data ?? []).find((a) => a.id === x.cash_account_id)?.balance.unit ?? baseUnit();
  const offered = [...new Set(allActive.map(unitOf))];
  const [unitPick, setUnitPick] = useState<string | null>(null);
  const unit = unitPick && offered.includes(unitPick) ? unitPick : (offered[0] ?? baseUnit());
  const active = allActive.filter((x) => unitOf(x) === unit);
  const [terminal, setTerminal] = useState("");
  const [amount, setAmount] = useState("");
  const [attempt, setAttempt] = useState<PosAttempt | null>(null);
  const posted = useRef(new Set<string>());
  const chosen = active.find((x) => x.id === (terminal || active[0]?.id));
  const typed = amount || defaultAmount;
  const minor = toMinor(typed, unit);
  const bad = !minor || amountError(typed, unit);
  const waiting = attempt?.state === "pending";

  // ask the terminal until it answers; the approved receipt is reported once
  useEffect(() => {
    if (!attempt || attempt.state !== "pending") return;
    const timer = setTimeout(() => {
      poll.mutate(
        { id: attempt.id },
        {
          onSuccess: (next) => setAttempt(next),
          onError: (e) => toast.add({ title: errorText(e), type: "error" }),
        },
      );
    }, POLL_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);
  useEffect(() => {
    if (!attempt || attempt.state !== "approved" || posted.current.has(attempt.id)) return;
    posted.current.add(attempt.id);
    const acc = (accounts.data ?? []).find((a) => a.id === chosen?.cash_account_id);
    onApproved(attempt, chosen?.label ?? "", acc?.name ?? "");
    setAmount("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  if (allActive.length === 0) return null;
  return (
    <fieldset className="flex flex-col gap-2 rounded-lg border p-3" data-testid="pos-block">
      <legend className="px-1 text-small font-medium">{t("core.pos.pay_title")}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        <SelectField
          label={t("core.pos.terminal")}
          value={chosen?.id ?? ""}
          onChange={setTerminal}
          options={active.map((x) => ({ value: x.id, label: x.label }))}
          searchable
          testId="pos-terminal"
        />
        <TextField
          label={t("core.pos.amount")}
          value={typed}
          onChange={setAmount}
          inputMode="decimal"
          entry="money"
          dir="ltr"
          example={t("core.example.amount")}
          testId="pos-amount"
        />
        <CurrencyChip
          units={offered}
          value={unit}
          label={t("core.fx.currency")}
          onChange={(u) => {
            setUnitPick(u);
            setTerminal("");
          }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {waiting ? (
          <>
            <span role="status" className="text-small text-muted-foreground" data-testid="pos-waiting">
              {t("core.pos.waiting")}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="pos-cancel"
              disabled={cancel.isPending}
              onClick={() =>
                cancel.mutate(
                  { id: attempt.id },
                  {
                    onSuccess: (next) => setAttempt(next),
                    onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                  },
                )
              }
            >
              {t("core.pos.cancel_charge")}
            </Button>
          </>
        ) : (
          <Button
            type="button"
            data-testid="pos-charge"
            disabled={charge.isPending || !party || !chosen || !!bad}
            onClick={() =>
              charge.mutate(
                {
                  terminal_id: chosen?.id ?? "",
                  party_id: party,
                  amount_minor: minor ?? "0",
                  unit,
                  date: isoDate(date) as IsoDate,
                  ...(invoice ? { invoice_id: invoice } : {}),
                },
                {
                  onSuccess: (next) => setAttempt(next),
                  onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                },
              )
            }
          >
            {t("core.pos.charge")}
          </Button>
        )}
        {!party ? <span className="text-caption text-muted-foreground">{t("core.pos.need_party")}</span> : null}
      </div>
      {attempt && !waiting ? <PosResult attempt={attempt} /> : null}
    </fieldset>
  );
}

function PosResult({ attempt }: { attempt: PosAttempt }) {
  const t = useT();
  const fmt = useFormat();
  const ok = attempt.state === "approved";
  return (
    <p
      role="status"
      className={ok ? "text-small text-success" : "text-small text-destructive"}
      data-testid="pos-result"
      data-state={attempt.state}
    >
      {t(`core.pos.s_${attempt.state}`)} · {fmt.money(attempt.amount)}
      {ok ? (
        <>
          {" · "}
          {t("core.pos.rrn")} <bdi dir="ltr">{attempt.rrn}</bdi> · <bdi dir="ltr">{attempt.masked_card}</bdi>
        </>
      ) : attempt.reason ? (
        <> · {attempt.reason}</>
      ) : null}
    </p>
  );
}

/** Settings page: the card terminals (name, type, address, linked bank account). */
export function PosTerminalsPage() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const terminals = useCoreQuery("core.pos.terminals", {});
  const accounts = useCoreQuery("core.money.accounts", {});
  const save = useCoreMutation("core.pos.terminal_save");
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const [adapter, setAdapter] = useState<string>("fake");
  const [link, setLink] = useState<string>("lan");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("");
  const [tid, setTid] = useState("");
  const [account, setAccount] = useState("");
  const accName = (id: string | null) => (accounts.data ?? []).find((a) => a.id === id)?.name ?? "";
  const address = (r: { link: string; host: string; port: number; serial_port: string }) =>
    r.link === "lan" ? `${r.host}:${r.port}` : r.link === "serial" ? r.serial_port : "";
  return (
    <div className="flex flex-col gap-4" data-testid="pos-terminals">
      <Panel title={t("core.pos.terminals_title")}>
        <p className="mb-2 text-small text-muted-foreground">{t("core.pos.terminals_hint")}</p>
        <table className="w-full text-small" data-testid="pos-terminal-table">
          <thead>
            <tr className="text-start">
              <th>{t("core.pos.col_name")}</th>
              <th>{t("core.pos.col_type")}</th>
              <th>{t("core.pos.col_address")}</th>
              <th>{t("core.pos.col_account")}</th>
            </tr>
          </thead>
          <tbody>
            {(terminals.data ?? []).map((r) => (
              <tr key={r.id} data-testid="pos-terminal-row">
                <td>{r.label}</td>
                <td>{t(`core.pos.adapter_${r.adapter as (typeof ADAPTERS)[number]}`)}</td>
                <td dir="ltr">{address(r)}</td>
                <td>{accName(r.cash_account_id)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <Panel title={t("core.pos.add_terminal")}>
        <div className="grid gap-2 sm:grid-cols-2">
          <TextField
            label={t("core.pos.code")}
            value={code}
            onChange={setCode}
            dir="ltr"
            example={t("core.example.pos_code")}
            testId="pos-code"
          />
          <TextField
            label={t("core.pos.label")}
            value={label}
            onChange={setLabel}
            example={t("core.example.pos_label")}
            testId="pos-label"
          />
          <SelectField
            label={t("core.pos.adapter")}
            value={adapter}
            onChange={setAdapter}
            options={ADAPTERS.map((a) => ({ value: a, label: t(`core.pos.adapter_${a}`) }))}
            testId="pos-adapter"
          />
          <SelectField
            label={t("core.pos.link")}
            value={link}
            onChange={setLink}
            options={LINKS.map((a) => ({ value: a, label: t(`core.pos.link_${a}`) }))}
          />
          <TextField
            label={t("core.pos.host")}
            value={host}
            onChange={setHost}
            dir="ltr"
            example={t("core.example.host")}
          />
          <TextField
            label={t("core.pos.port")}
            value={port}
            onChange={setPort}
            dir="ltr"
            inputMode="numeric"
            example={t("core.example.port")}
          />
          <TextField
            label={t("core.pos.terminal_id")}
            value={tid}
            onChange={setTid}
            dir="ltr"
            example={t("core.example.terminal_id")}
            testId="pos-tid"
          />
          <SelectField
            label={t("core.pos.col_account")}
            value={account}
            onChange={setAccount}
            options={(accounts.data ?? []).map((a) => ({ value: a.id, label: a.name }))}
            placeholder={t("core.pos.pick")}
            searchable
            testId="pos-account"
          />
        </div>
        <div className="mt-2">
          <Button
            data-testid="pos-save"
            disabled={save.isPending || !code.trim() || !label.trim() || !tid.trim() || !account}
            onClick={() =>
              save.mutate(
                {
                  code: code.trim(),
                  label: label.trim(),
                  adapter,
                  link: link as (typeof LINKS)[number],
                  host: host.trim(),
                  port: port.trim(),
                  terminal_id: tid.trim(),
                  cash_account_id: account,
                },
                {
                  onSuccess: () => {
                    setCode("");
                    setLabel("");
                    setTid("");
                    toast.add({ title: t("core.pos.saved"), type: "success" });
                  },
                  onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                },
              )
            }
          >
            {t("core.common.save")}
          </Button>
        </div>
      </Panel>
    </div>
  );
}

/** Daily terminal settlement: approved totals per terminal, matched against the bank figure. */
export function PosSettlementScreen() {
  const t = useT();
  const fmt = useFormat();
  const [date, setDate] = useState<string>(workingDate());
  const [bank, setBank] = useState("");
  const bankMinor = bank.trim() ? toMinor(bank, baseUnit()) : null;
  const report = useCoreQuery("core.pos.settlement", {
    date: isoDate(date),
    ...(bankMinor ? { bank_total_minor: bankMinor } : {}),
  });
  const data = report.data;
  const diff = data?.difference_minor ?? null;
  return (
    <Screen title={t("core.pos.settle_title")} description={t("core.pos.settle_hint")} testId="pos-settlement">
      <Panel title={t("core.pos.settle_title")}>
        <div className="grid gap-2 sm:grid-cols-2">
          <TextField label={t("core.pos.date")} type="date" value={date} onChange={setDate} testId="pos-date" />
          <TextField
            label={t("core.pos.bank_total")}
            value={bank}
            onChange={setBank}
            inputMode="decimal"
            entry="money"
            dir="ltr"
            example={t("core.example.amount")}
            testId="pos-bank"
          />
        </div>
      </Panel>
      <Panel title={t("core.pos.by_terminal")}>
        {(data?.terminals ?? []).length === 0 ? (
          <p className="text-small text-muted-foreground" data-testid="pos-settle-empty">
            {t("core.pos.empty")}
          </p>
        ) : (
          <table className="w-full text-small" data-testid="pos-settle-table">
            <thead>
              <tr className="text-start">
                <th>{t("core.pos.terminal")}</th>
                <th>{t("core.pos.s_approved")}</th>
                <th>{t("core.pos.approved_total")}</th>
                <th>{t("core.pos.s_declined")}</th>
                <th>{t("core.pos.s_timeout")}</th>
                <th>{t("core.pos.s_cancelled")}</th>
              </tr>
            </thead>
            <tbody>
              {(data?.terminals ?? []).map((r) => (
                <tr key={r.terminal_id} data-testid="pos-settle-row">
                  <td>
                    {r.label} <bdi dir="ltr">{r.terminal_code}</bdi>
                  </td>
                  <td>{fmt.number(r.approved_count)}</td>
                  <td>{fmt.money(r.approved_total)}</td>
                  <td>{fmt.number(r.declined)}</td>
                  <td>{fmt.number(r.timeout)}</td>
                  <td>{fmt.number(r.cancelled)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-2 flex flex-wrap gap-4 text-small font-medium" data-testid="pos-settle-total">
          <span>
            {t("core.pos.approved_total")}: {fmt.money(iqdOf(data?.approved_total_minor ?? "0"))}
          </span>
          {diff !== null ? (
            <span data-testid="pos-settle-diff" data-zero={diff === "0" ? "yes" : "no"}>
              {t("core.pos.difference")}: {fmt.money(iqdOf(diff))}
            </span>
          ) : null}
        </p>
      </Panel>
    </Screen>
  );
}
