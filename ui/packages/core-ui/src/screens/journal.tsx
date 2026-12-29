import {
  type Account,
  toUserDecimal,
  CapabilityError,
  decIsZero,
  decSub,
  decSum,
  intStr,
  isoDate,
  type JournalDraft,
} from "@sarbast/client-core";
import { PartyField } from "../party-field";
import { contextOfKind, defaultAccountFor } from "../party-account";
import { baseUnit, dirOf, useLocale, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  KEYS,
  Lookup,
  matchKey,
  NumberInput,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
  TemplateMenu,
  useFormTemplates,
  useLineGrid,
  useSheetPrefs,
  useToast,
} from "@sarbast/ui-kit";
import { useDraftClose, useDraftState } from "@sarbast/sdk";
import { useNavigate } from "@tanstack/react-router";
import { Plus, Trash2 } from "lucide-react";
import { Fragment, type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from "react";
import { DrCrFooter } from "../drcr-footer";
import { getDocDescription } from "../doc-descriptions";
import { CurrencyChip, FxRateBlock, NO_FX, type FxState } from "../fx";
import { wireRate } from "../fx-math";
import { useShop } from "../shop";
import { JournalDrafts } from "./journal-drafts";
import { iqdOf, useCoreMutation, useCoreQuery, useErrorText, useFieldErrors, useMoney, workingDate } from "../lib";
import { Panel, plainAmount, Screen, TextField, toMinor } from "../ui";
import { takeJournalSeed } from "./journal-copy";
import { QuickParty } from "./quick-party";
import { voucherLines } from "../voice/line";
import { VoiceLauncher } from "../voice/voice-entry";

interface JLine {
  key: number;
  account: string;
  /** Optional contact the line moves (sub-ledger). */
  party?: string;
  debit: string;
  credit: string;
  /** Foreign currency of the typed amount; empty = the base currency. */
  unit?: string;
  fx?: FxState;
  /** The rate the line shows when none is typed: the company table's for the date. */
  tableRate?: string;
  /** Base-currency minor units of the typed foreign amount (frozen with the rate on the line). */
  base?: string;
}

type Cell = "account" | "debit" | "credit";

const SIDES = ["debit", "credit"] as const;
type JournalTemplate = { memo: string; lines: Pick<JLine, "account" | "party" | "debit" | "credit">[] };
const blank = (key: number): JLine => ({ key, account: "", debit: "", credit: "" });
const isEmpty = (l: JLine) => !l.account && !l.debit.trim() && !l.credit.trim();
const nextKey = (lines: readonly JLine[]) => Math.max(0, ...lines.map((l) => l.key)) + 1;

/** "Assets › Cash › Main till" for the status line. */
function accountPath(accounts: readonly Account[], id: string): string {
  const names: string[] = [];
  let at = accounts.find((a) => a.id === id);
  while (at && names.length < 10) {
    names.unshift(at.name);
    const parent: string | null = at.parent_id;
    at = accounts.find((a) => a.id === parent);
  }
  return names.join(" › ");
}

/** Keyboard-first journal entry; posting stays disabled until debits equal credits. */
export function JournalScreen({ onDone }: { onDone?: () => void } = {}) {
  const t = useT();
  const locale = useLocale();
  const money = useMoney();
  const toast = useToast();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const sheet = useSheetPrefs();
  const decimalMark = toUserDecimal("1.5").includes(",") ? "," : ".";
  const accounts = useCoreQuery("core.account.list", {});
  const post = useCoreMutation("core.journal.post");
  const undo = useCoreMutation("core.journal.reverse");
  const server = useFieldErrors(post.error);
  const shop = useShop();
  const save = useCoreMutation("core.journal.draft_save");
  const postSaved = useCoreMutation("core.journal.draft_post");
  const leaves = (accounts.data ?? []).filter((a) => !a.is_group);
  const parties = useCoreQuery("core.party.list", { kind: "all" });
  const closeDraft = useDraftClose();
  const [date, setDate] = useDraftState<string>("date", () => workingDate());
  const [memo, setMemo] = useDraftState("memo", () => getDocDescription("journal"));
  const [lines, setLines] = useDraftState<JLine[]>("lines", [blank(1), blank(2)]);
  const [current, setCurrent] = useState(1);
  // the saved draft the form holds, if any
  const [draft, setDraft] = useDraftState<{ id: string; version: number } | null>("draft", null);
  // the form as that draft last had it: anything else on screen is unsaved
  const [kept, setKept] = useDraftState("draft_kept", "");
  // an entry copied from the document list fills the form once the accounts are known
  const seed = useRef(takeJournalSeed());
  useEffect(() => {
    const from = seed.current;
    if (!from || !accounts.data || !parties.data) return;
    seed.current = null;
    const text = (m: { unit: string; minor: string }) => (m.minor === "0" ? "" : plainAmount(m));
    setMemo(from.memo);
    setLines(
      // the balancing lines of a foreign currency are written again when the copy is posted
      from.lines
        .filter((l) => !shop || !l.clearing)
        .map((l, i) => ({
          ...(shop && l.rate && (l.debit.unit !== baseUnit() || l.credit.unit !== baseUnit())
            ? { unit: l.debit.unit, fx: { rate: l.rate, source: "manual", at: "" } }
            : {}),
          key: i + 1,
          account: leaves.find((a) => `${a.code} ${a.name}` === l.account)?.id ?? "",
          party: (parties.data ?? []).find((p) => p.name === l.party)?.id,
          debit: text(l.debit),
          credit: text(l.credit),
        })),
    );
  });
  const [tried, setTried] = useState(false);
  const [review, setReview] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const {
    gridRef: grid,
    focusCell: focusAny,
    addRow,
    removeKey: removeLine,
    onKey: onGridKey,
  } = useLineGrid<JLine>({ rows: lines, setRows: setLines, blank, isEmpty, current, firstCell: "account" });
  const focusCell = (key: number, cell: Cell) => focusAny(key, cell);
  const addLine = () => addRow();

  const foreign = (l: JLine) => !!l.unit && l.unit !== baseUnit();
  /** Base minor units of one side of a line; a foreign line uses its frozen base equivalent. */
  const cell = (l: JLine, side: "debit" | "credit") => {
    const v = l[side];
    if (!v.trim()) return intStr("0");
    if (!foreign(l)) return toMinor(v, baseUnit());
    return toMinor(v, l.unit ?? "") === null || !l.base ? null : intStr(l.base);
  };
  const currencies = useCoreQuery("core.currency.list", {});
  const units = [baseUnit(), ...(currencies.data ?? []).map((c) => c.code).filter((u) => u !== baseUnit())];
  const dr = decSum(lines.map((l) => cell(l, "debit") ?? "0"));
  const cr = decSum(lines.map((l) => cell(l, "credit") ?? "0"));
  const diff = decSub(dr, cr);
  const balanced = decIsZero(diff) && !decIsZero(dr);
  /** Put the missing amount on the current (or first empty) line so the entry balances in one keystroke. */
  const balanceInto = () => {
    if (decIsZero(diff)) return;
    const needDebit = diff.startsWith("-");
    const target =
      lines.find((l) => l.key === current && !l.debit.trim() && !l.credit.trim()) ??
      lines.find((l) => !l.debit.trim() && !l.credit.trim());
    const text = plainAmount({ unit: baseUnit(), minor: needDebit ? diff.slice(1) : diff });
    if (target) setLine(target.key, { [needDebit ? "debit" : "credit"]: text, unit: undefined, base: undefined });
    else {
      const key = nextKey(lines);
      setLines([...lines, { ...blank(key), [needDebit ? "debit" : "credit"]: text }]);
    }
  };
  const badNumber = lines.some((l) => cell(l, "debit") === null || cell(l, "credit") === null);
  const missingAccount = lines.some((l) => !l.account && (l.debit.trim() || l.credit.trim()));
  const used = lines.filter((l) => l.account);
  const row = lines.find((l) => l.key === current) ?? lines[0];
  const rowAccount = leaves.find((a) => a.id === row?.account);

  const setLine = (key: number, patch: Partial<JLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const toNextRow = (key: number) => {
    const next = lines[lines.findIndex((l) => l.key === key) + 1];
    if (next) focusCell(next.key, "account");
    else addLine();
  };
  const askPost = () => {
    setTried(true);
    if (!balanced || badNumber || missingAccount || used.length < 2) {
      toast.add({
        title: t(used.length < 2 ? "core.error.journal.two_lines" : "core.error.journal.unbalanced"),
        type: "error",
      });
      return;
    }
    setReview(true);
  };

  /** A line as the server takes it: a shop's foreign line keeps its currency, amount and rate. */
  const wire = (l: JLine) => {
    const head = { account_id: l.account, ...(l.party ? { party_id: l.party } : {}) };
    if (!shop || !foreign(l))
      return { ...head, debit_minor: cell(l, "debit") ?? intStr("0"), credit_minor: cell(l, "credit") ?? intStr("0") };
    const unit = l.unit ?? "";
    const own = (v: string) => (v.trim() && toMinor(v, unit)) || intStr("0");
    return {
      ...head,
      unit,
      ...(wireRate(l.fx?.rate, l.tableRate) ? { rate: wireRate(l.fx?.rate, l.tableRate) } : {}),
      ...(l.base ? { base_minor: intStr(l.base) } : {}),
      debit_minor: own(l.debit),
      credit_minor: own(l.credit),
    };
  };
  const failed = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  const draftBody = () => ({
    ...(draft ?? {}),
    date: isoDate(date),
    memo,
    lines: lines.filter((l) => !isEmpty(l)).map(wire),
  });
  const formKey = (day: string, text: string, rows: JLine[]) =>
    JSON.stringify([
      day,
      text,
      rows.filter((l) => !isEmpty(l)).map((l) => [l.account, l.party, l.unit, l.debit, l.credit, l.fx?.rate]),
    ]);
  const dirty = draft ? formKey(isoDate(date), memo, lines) !== kept : lines.some((l) => !isEmpty(l));
  /** A draft posted or deleted on another device: keep what is on screen, forget its id. */
  const draftFailed = (e: unknown) => {
    if (!(draft && e instanceof CapabilityError && `${e.envelope.kind} ${e.envelope.code}`.includes("not_found")))
      return failed(e);
    setDraft(null);
    toast.add({ title: t("core.journal.draft_gone"), type: "error" });
  };
  const clear = () => {
    setDraft(null);
    setMemo("");
    setLines([blank(1), blank(2)]);
  };
  const openDraft = (d: JournalDraft) => {
    setDraft({ id: d.id, version: d.version });
    setDate(d.date);
    setMemo(d.memo);
    const text = (unit: string, minor?: string) => (!minor || minor === "0" ? "" : plainAmount({ unit, minor }));
    const rows = d.lines.map((l, i) => ({
      key: i + 1,
      account: l.account_id ?? "",
      party: l.party_id,
      unit: l.unit,
      fx: l.rate ? { rate: l.rate, source: "manual", at: "" } : undefined,
      base: l.base_minor,
      debit: text(l.unit ?? baseUnit(), l.debit_minor),
      credit: text(l.unit ?? baseUnit(), l.credit_minor),
    }));
    setLines(rows.length > 1 ? rows : [...rows, blank(rows.length + 1)]);
    setKept(formKey(d.date, d.memo, rows));
  };
  const saveDraft = () => {
    const now = formKey(isoDate(date), memo, lines);
    save.mutate(draftBody(), {
      onSuccess: (done) => {
        setDraft(done);
        setKept(now);
        toast.add({ title: t("core.journal.draft_saved"), type: "success" });
      },
      onError: draftFailed,
    });
  };

  const submit = () => {
    setReview(false);
    const entry = {
      date: isoDate(date),
      memo: [
        memo,
        ...used
          .filter((l) => !shop && foreign(l))
          .map((l) => `${l.debit.trim() || l.credit.trim()} ${l.unit}${l.fx?.rate ? ` @ ${l.fx.rate}` : ""}`),
      ]
        .filter(Boolean)
        .join(" | "),
      lines: used.map(wire),
    };
    const done_ = {
      onSuccess: (done: { id: string; number: string }) => {
        // undo = a reversing entry, never a delete; the toast stays long enough to click (7.2)
        toast.add({
          title: t("core.journal.posted_toast", { number: done.number }),
          type: "success",
          timeout: 10000,
          actionProps: {
            children: t("core.document.undo"),
            onClick: () =>
              undo.mutate(
                { entry_id: done.id, date: isoDate(date), reason: t("core.document.undo_reason") },
                {
                  onSuccess: () =>
                    toast.add({ title: t("core.document.undone_toast", { number: done.number }), type: "success" }),
                  onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                },
              ),
          },
        });
        closeDraft();
        if (onDone) onDone();
        else navigate({ to: "/documents" });
      },
      onError: draftFailed,
    };
    if (!draft) {
      post.mutate(entry, done_);
      return;
    }
    // a saved draft is saved once more and posted from there, so it cannot be posted twice
    save.mutate(draftBody(), {
      onSuccess: (kept) => {
        setDraft(kept);
        postSaved.mutate({ id: kept.id }, done_);
      },
      onError: draftFailed,
    });
  };

  const onWindowKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    // the draft is kept as you type; never let the browser save the page
    if (matchKey(event, "save")) event.preventDefault();
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
    const run = (action: () => void) => {
      event.preventDefault();
      action();
    };
    if (matchKey(event, "post")) run(askPost);
    else if (matchKey(event, "find")) run(() => row && focusCell(row.key, "account"));
    else onGridKey(event);
  };
  const keyHandler = useRef(onWindowKey);
  useEffect(() => {
    keyHandler.current = onWindowKey;
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyHandler.current(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const tpl = useFormTemplates<JournalTemplate>("journal");
  const todayIso = isoDate(date);
  const applyTemplate = (p: JournalTemplate) => {
    setMemo(p.memo);
    setLines(p.lines.map((l, i) => ({ ...blank(i + 1), ...l })));
    toast.add({ title: t("core.template.applied"), type: "info" });
  };

  const onAmountKey = (event: ReactKeyboardEvent, line: JLine, cell: "debit" | "credit") => {
    // Spreadsheet-style input (Settings): Ctrl+D copies the cell above, Enter can go down the column.
    if (sheet.fillDown && event.ctrlKey && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "d") {
      event.preventDefault();
      const above = lines[lines.findIndex((l) => l.key === line.key) - 1];
      if (above?.[cell].trim()) setLine(line.key, { [cell]: above[cell], [cell === "debit" ? "credit" : "debit"]: "" });
      return;
    }
    if (event.key !== "Enter" || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const below = lines[lines.findIndex((l) => l.key === line.key) + 1];
    if (sheet.enterDown && below) focusCell(below.key, cell);
    else if (cell === "debit" && !line.debit.trim()) focusCell(line.key, "credit");
    else toNextRow(line.key);
  };

  return (
    <Screen
      title={t("core.journal.title")}
      description={t("core.journal.description")}
      actions={
        <>
          <TemplateMenu<JournalTemplate>
            labels={{
              trigger: t("core.template.trigger"),
              save: t("core.template.save"),
              namePlaceholder: t("core.template.name_placeholder"),
              everyDays: t("core.template.every_days"),
              empty: t("core.template.empty"),
              due: t("core.template.due"),
              remove: t("core.template.remove"),
            }}
            templates={tpl.templates}
            today={todayIso}
            canSave={used.length > 0}
            onApply={(x) => {
              tpl.touch(x.id, todayIso);
              applyTemplate(x.payload);
            }}
            onSave={(name, every) =>
              tpl.save(
                name,
                {
                  memo,
                  lines: used.map((l) => ({ account: l.account, party: l.party, debit: l.debit, credit: l.credit })),
                },
                every,
                todayIso,
              )
            }
            onRemove={tpl.remove}
            testId="journal-templates"
          />
          <VoiceLauncher
            kinds={["voucher"]}
            testId="journal-voice"
            onApply={(v) => {
              if (v.kind !== "voucher") return;
              setDate(v.date);
              setMemo(v.description);
              setLines(voucherLines(v).map((l, i) => ({ ...blank(i + 1), ...l })));
            }}
          />
          {shop ? (
            <Button
              variant="outline"
              onClick={saveDraft}
              disabled={save.isPending || (!memo.trim() && lines.every(isEmpty))}
              data-testid="journal-save-draft"
            >
              {t("core.journal.draft_save")}
            </Button>
          ) : null}
          <Button
            onClick={askPost}
            disabled={post.isPending || !balanced}
            title={KEYS.post.label}
            data-testid="journal-post"
          >
            {t("core.journal.post")}
          </Button>
        </>
      }
    >
      {shop ? (
        <JournalDrafts
          current={draft?.id}
          dirty={dirty}
          onOpen={openDraft}
          onGone={(id) => id === draft?.id && clear()}
        />
      ) : null}
      <Panel>
        <div className="grid gap-4 md:grid-cols-3">
          <TextField
            label={t("core.invoice.date")}
            type="date"
            warnDate
            value={date}
            onChange={setDate}
            hint={t("core.example.date_hint")}
            required
          />
          <TextField
            className="md:col-span-2"
            label={t("core.journal.memo")}
            value={memo}
            onChange={setMemo}
            example={t("core.example.memo")}
          />
        </div>
      </Panel>
      <Panel
        title={t("core.invoice.lines")}
        actions={
          <Button variant="outline" size="sm" onClick={addLine} title={KEYS.newLine.label}>
            <Plus aria-hidden />
            {t("core.invoice.add_line")}
          </Button>
        }
      >
        <div ref={grid} className="overflow-x-auto">
          <Table className="min-w-[36rem]">
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">#</TableHead>
                <TableHead className="w-1/2">{t("core.report.col.account")}</TableHead>
                <TableHead>{t("core.money.party")}</TableHead>
                <TableHead className="text-end">{t("core.report.col.debit")}</TableHead>
                <TableHead className="text-end">{t("core.report.col.credit")}</TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">{t("core.common.actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((l, n) => (
                <Fragment key={l.key}>
                  <TableRow onFocus={() => setCurrent(l.key)} className={cn(l.key === row?.key && "bg-muted/40")}>
                    <TableCell className="text-muted-foreground">{n + 1}</TableCell>
                    <TableCell data-cell={`${l.key}:account`} className="py-1">
                      <Lookup
                        testId={`journal-account-${n}`}
                        label={t("core.report.col.account")}
                        placeholder={t("core.common.choose")}
                        empty={t("kit.no_results")}
                        invalid={tried && !l.account && !!(l.debit.trim() || l.credit.trim())}
                        columns={[
                          { label: t("core.report.col.account") },
                          { label: t("core.report.col.code") },
                          { label: t("core.contact.balance"), end: true },
                        ]}
                        options={leaves.map((a) => ({
                          id: a.id,
                          label: `${a.code} · ${a.name}`,
                          search: a.code,
                          exact: [a.code],
                          cells: [a.name, a.code, money.amount(a.balance)],
                        }))}
                        value={l.account}
                        onSelect={(id) => setLine(l.key, { account: id })}
                        onNext={() => focusCell(l.key, "debit")}
                      />
                    </TableCell>
                    <TableCell data-cell={`${l.key}:party`} className="py-1">
                      <div className={shop ? "flex min-w-48 flex-col items-start gap-1" : "contents"}>
                        <PartyField
                          testId={`journal-party-${n}`}
                          label={t("core.money.party")}
                          placeholder={t("core.common.none")}
                          filter={{ all: true }}
                          value={l.party ?? ""}
                          onSelect={(id, hit) =>
                            setLine(l.key, {
                              party: id,
                              // FLOW-4.2: a person on a line without an account defaults it by context (sale = receivable, purchase = payable).
                              ...(!l.account && id
                                ? { account: defaultAccountFor(contextOfKind(hit?.kind), leaves) ?? "" }
                                : {}),
                            })
                          }
                          onNext={() => focusCell(l.key, "debit")}
                        />
                        <QuickParty onCreated={(id) => setLine(l.key, { party: id })} />
                      </div>
                    </TableCell>
                    {SIDES.map((side) => (
                      <TableCell key={side} data-cell={`${l.key}:${side}`} className="py-1">
                        <NumberInput
                          aria-label={t(`core.report.col.${side}`)}
                          aria-invalid={cell(l, side) === null ? true : undefined}
                          inputMode="decimal"
                          dir="ltr"
                          className="text-end tabular-nums"
                          spreadsheet="money"
                          decimalMark={decimalMark}
                          value={l[side]}
                          onValueChange={(value) => {
                            const other = side === "debit" ? "credit" : "debit";
                            setLine(l.key, { [side]: value, [other]: value ? "" : l[other] });
                          }}
                          onKeyDown={(e) => onAmountKey(e, l, side)}
                          data-testid={`journal-${side}-${n}`}
                        />
                      </TableCell>
                    ))}
                    <TableCell className="flex items-center gap-1 py-1">
                      <CurrencyChip
                        units={units}
                        value={l.unit ?? baseUnit()}
                        label={`${t("core.fx.currency")} ${n + 1}`}
                        onChange={(u) =>
                          setLine(l.key, {
                            unit: u === baseUnit() ? undefined : u,
                            fx: NO_FX,
                            tableRate: undefined,
                            base: undefined,
                          })
                        }
                      />
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("core.invoice.remove_line")}
                        title={`${t("core.invoice.remove_line")} (${KEYS.removeLine.label})`}
                        disabled={lines.length <= 2 && isEmpty(l)}
                        onClick={() => removeLine(l.key)}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    </TableCell>
                  </TableRow>
                  {foreign(l) ? (
                    <TableRow>
                      <TableCell colSpan={6} className="py-1">
                        <FxRateBlock
                          unit={l.unit ?? ""}
                          date={isoDate(date)}
                          amount={l.debit.trim() || l.credit.trim()}
                          value={l.fx ?? NO_FX}
                          onChange={(fx) => setLine(l.key, { fx })}
                          onBase={(b, rate) =>
                            setLine(l.key, { base: b === null ? undefined : b.toString(), tableRate: rate })
                          }
                        />
                      </TableCell>
                    </TableRow>
                  ) : null}
                </Fragment>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow className="font-semibold">
                <TableCell />
                <TableCell>{t("core.report.col.total")}</TableCell>
                <TableCell className="text-end">
                  <Amount value={money.amount(iqdOf(dr))} />
                </TableCell>
                <TableCell className="text-end">
                  <Amount value={money.amount(iqdOf(cr))} />
                </TableCell>
                <TableCell />
              </TableRow>
            </TableFooter>
          </Table>
        </div>
        <DrCrFooter
          debit={BigInt(dr)}
          credit={BigInt(cr)}
          unit={baseUnit()}
          onBalance={balanceInto}
          balanceLabel={t("core.journal.balance_line")}
        />
        <div
          data-testid="journal-status-line"
          className="flex min-h-5 flex-wrap justify-between gap-2 text-caption text-muted-foreground"
        >
          {rowAccount ? (
            <>
              <bdi>{accountPath(accounts.data ?? [], rowAccount.id)}</bdi>
              <span>
                {t("core.contact.balance")}: <Amount value={money.amount(rowAccount.balance)} />
              </span>
            </>
          ) : null}
        </div>
        {server.lines ? (
          <p role="alert" className="text-small text-destructive">
            {server.lines}
          </p>
        ) : null}
      </Panel>
      <Dialog open={review} onOpenChange={setReview}>
        <DialogContent dir={dirOf(locale)} closeLabel={t("kit.close")} initialFocus={confirmRef}>
          <DialogHeader>
            <DialogTitle>{t("core.journal.review_title")}</DialogTitle>
            <DialogDescription>{t("core.journal.review_body")}</DialogDescription>
          </DialogHeader>
          <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto text-small">
            {used.map((l) => (
              <li key={l.key} className="flex justify-between gap-3">
                <bdi>{accountPath(accounts.data ?? [], l.account)}</bdi>
                <span className="whitespace-nowrap">
                  {t(l.debit.trim() ? "core.report.col.debit" : "core.report.col.credit")}{" "}
                  <Amount value={money.amount(iqdOf(cell(l, l.debit.trim() ? "debit" : "credit") ?? "0"))} />
                </span>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReview(false)}>
              {t("core.common.cancel")}
            </Button>
            <Button ref={confirmRef} onClick={submit} data-testid="journal-confirm">
              {t("core.journal.post")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Screen>
  );
}
