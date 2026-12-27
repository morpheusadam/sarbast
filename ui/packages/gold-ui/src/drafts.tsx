import type { VoucherDraft } from "@sarbast/client-gold";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  Checkbox,
  type DataColumn,
  DataTable,
  Label,
  PrintPortal,
  QueryState,
  useFocusReturn,
  useToast,
} from "@sarbast/ui-kit";
import { Ban, Check, ChevronsLeft, Layers, Printer, RotateCcw, Search, X } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import {
  breakdownRows,
  type DraftFilter,
  type DraftKeyAction,
  type DraftLineRow,
  draftKeyAction,
  draftNet,
  draftParties,
  draftsNet,
  EMPTY_FILTER,
  filterDrafts,
  matchCode,
  pickedIds,
} from "./drafts-filter";
import { iqdOf, useGoldErrorText, useGoldFormat, useGoldMutation, useGoldQuery } from "./lib";
import { DateBox, LookupField, Panel, Screen, TextField } from "./ui";

const KINDS = [
  "gold_in",
  "gold_out",
  "money_in",
  "money_out",
  "buy",
  "sell",
  "claim",
  "debt",
  "claim_money",
  "debt_money",
  "weight_gain",
  "weight_loss",
  "to_weight",
  "cheque_in",
  "cheque_out",
  "cheque_return",
  "note",
] as const;

/** A signed money amount: the party owes more (debit tone) or less (credit tone). */
function AmountCell({ minor }: { minor: bigint }) {
  const gf = useGoldFormat();
  return (
    <Amount
      value={gf.amount(iqdOf(minor.toString()))}
      tone={minor > 0n ? "debit" : minor < 0n ? "credit" : "neutral"}
    />
  );
}

/** Binds F7 (discard), F8 (print) and F9 (post) to the selected drafts while the selection bar is shown. */
function DraftKeys({ onKey }: { onKey: (action: DraftKeyAction) => void }) {
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const action = draftKeyAction(e.key);
      if (!action) return;
      e.preventDefault();
      onKey(action);
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [onKey]);
  return null;
}

/** Vouchers kept as drafts: nothing is booked until one is posted; dropping one voids it (never deleted). */
export function DraftsScreen() {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const list = useGoldQuery("gold.voucher.drafts", {});
  const post = useGoldMutation("gold.voucher.post_draft");
  const discard = useGoldMutation("gold.voucher.discard_draft");
  const busy = post.isPending || discard.isPending;
  const checkId = useId();

  const [draft, setDraft] = useState<DraftFilter>(EMPTY_FILTER);
  const [applied, setApplied] = useState<DraftFilter>(EMPTY_FILTER);
  const [code, setCode] = useState("");
  const [codeApplied, setCodeApplied] = useState("");
  const [printRows, setPrintRows] = useState<VoucherDraft[] | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  useFocusReturn(confirmAll);
  const [breakdown, setBreakdown] = useState(false);
  const [options, setOptions] = useState(false);

  const all = useMemo(() => list.data ?? [], [list.data]);
  const rows = useMemo(() => matchCode(filterDrafts(all, applied), codeApplied), [all, applied, codeApplied]);
  const parties = useMemo(() => draftParties(all), [all]);
  const shown = useMemo(() => (breakdown ? breakdownRows(rows) : rows), [breakdown, rows]);
  const missed = codeApplied.trim() !== "" && rows.length === 0;
  const kindName = (k: (typeof KINDS)[number]) => t(`gold.voucher.kind.${k}`);

  useEffect(() => {
    if (!printRows) return;
    const done = () => setPrintRows(null);
    window.addEventListener("afterprint", done, { once: true });
    window.print();
    return () => window.removeEventListener("afterprint", done);
  }, [printRows]);

  const run = async (mode: "post" | "discard", picked: VoucherDraft[], clear?: () => void) => {
    let done = 0;
    for (const id of pickedIds(picked)) {
      try {
        await (mode === "post" ? post : discard).mutateAsync({ id });
        done += 1;
      } catch (e) {
        toast.add({ title: errorText(e), type: "error" });
        break;
      }
    }
    if (done > 0)
      toast.add({
        title: t(mode === "post" ? "gold.drafts.posted_many" : "gold.drafts.discarded_many", {
          count: fmt.number(String(done)),
        }),
        type: "success",
      });
    clear?.();
  };
  const reset = () => {
    setDraft(EMPTY_FILTER);
    setApplied(EMPTY_FILTER);
    setCode("");
    setCodeApplied("");
  };

  const columns: DataColumn<VoucherDraft>[] = [
    {
      id: "date",
      header: t("gold.drafts.date"),
      cell: (d) => fmt.date(d.date),
      sortValue: (d) => d.date,
      groupText: (d) => fmt.date(d.date),
      exportText: (d) => d.date,
    },
    {
      id: "party",
      header: t("gold.drafts.party"),
      cell: (d) => d.party ?? "",
      sortValue: (d) => d.party ?? "",
      groupText: (d) => d.party ?? "",
      exportText: (d) => d.party ?? "",
    },
    {
      id: "kinds",
      header: t("gold.drafts.kinds"),
      cell: (d) => d.kinds.map(kindName).join(" / "),
      groupText: (d) => d.kinds.map(kindName).join(" / "),
      exportText: (d) => d.kinds.map(kindName).join(" / "),
    },
    {
      id: "amount",
      header: t("gold.drafts.amount"),
      cell: (d) => <AmountCell minor={draftNet(d)} />,
      sortValue: (d) => Number(draftNet(d)),
      exportText: (d) => String(draftNet(d)),
      align: "end",
      footer: (list) => <AmountCell minor={draftsNet(list)} />,
    },
    { id: "note", header: t("gold.drafts.note"), cell: (d) => d.note, exportText: (d) => d.note ?? "" },
    {
      id: "actions",
      header: "",
      cell: (d) => (
        <span className="flex gap-1">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            data-testid={`draft-post-${d.id}`}
            onClick={() => void run("post", [d])}
          >
            <Check aria-hidden />
            {t("gold.drafts.post")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            data-testid={`draft-discard-${d.id}`}
            onClick={() => void run("discard", [d])}
          >
            <Ban aria-hidden />
            {t("gold.drafts.discard")}
          </Button>
        </span>
      ),
    },
  ];

  return (
    <Screen title={t("gold.drafts.title")} description={t("gold.drafts.description")} testId="gold-drafts">
      <Panel title={t("gold.drafts.scope")}>
        <div className="grid gap-3 md:grid-cols-2">
          <LookupField
            example={t("gold.example.name")}
            autoFocus
            label={t("gold.drafts.pick_account")}
            value={draft.party}
            onChange={(party) => setDraft({ ...draft, party })}
            options={[
              { value: "", label: t("gold.drafts.all_customers") },
              ...parties.map((p) => ({ value: p, label: p })),
            ]}
          />
          <LookupField
            label={t("gold.drafts.doc_kind")}
            value={draft.kind}
            onChange={(kind) => setDraft({ ...draft, kind: kind as DraftFilter["kind"] })}
            options={[
              { value: "", label: t("gold.drafts.all_docs") },
              ...KINDS.map((k) => ({ value: k, label: kindName(k) })),
            ]}
          />
          <div className="flex items-end gap-2">
            <Checkbox
              id={`${checkId}-from`}
              checked={draft.fromOn}
              onCheckedChange={(c) => setDraft({ ...draft, fromOn: c === true })}
            />
            <Label htmlFor={`${checkId}-from`} className="shrink-0">
              {t("gold.drafts.from_date")}
            </Label>
            <DateBox value={draft.from} onChange={(from) => setDraft({ ...draft, from, fromOn: from !== "" })} />
          </div>
          <div className="flex items-end gap-2">
            <Checkbox
              id={`${checkId}-to`}
              checked={draft.toOn}
              onCheckedChange={(c) => setDraft({ ...draft, toOn: c === true })}
            />
            <Label htmlFor={`${checkId}-to`} className="shrink-0">
              {t("gold.drafts.to_date")}
            </Label>
            <DateBox value={draft.to} onChange={(to) => setDraft({ ...draft, to, toOn: to !== "" })} />
          </div>
        </div>
        <p className="text-caption text-muted-foreground" data-testid="drafts-account-info">
          {t("gold.drafts.account_info", { count: fmt.number(String(filterDrafts(all, draft).length)) })}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setApplied(draft)} data-testid="drafts-make-list">
            <Search aria-hidden />
            {t("gold.drafts.make_list")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setDraft({ ...draft, from: "", fromOn: false, to: "", toOn: false });
              setApplied({ ...applied, from: "", fromOn: false, to: "", toOn: false });
            }}
          >
            {t("gold.drafts.range_all")}
          </Button>
        </div>
      </Panel>

      <Panel title={t("gold.drafts.by_barcode")}>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setCodeApplied(code);
          }}
        >
          <TextField
            example={t("gold.example.code")}
            label={t("gold.drafts.search_for")}
            value={code}
            onChange={setCode}
            dir="ltr"
          />
          <Button type="submit" size="sm" variant="outline" data-testid="drafts-code-go">
            <Search aria-hidden />
            {t("gold.drafts.search")}
          </Button>
        </form>
        {missed ? (
          <p className="text-caption text-destructive" role="status" data-testid="drafts-code-missing">
            {t("gold.drafts.code_missing")}
          </p>
        ) : null}
      </Panel>

      <Panel
        title={t("gold.drafts.list")}
        actions={
          <span className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              aria-expanded={options}
              onClick={() => setOptions(!options)}
              data-testid="drafts-options"
            >
              <ChevronsLeft aria-hidden />
              {t("gold.drafts.options")}
            </Button>
            <Button size="sm" variant="outline" onClick={reset} data-testid="drafts-reset">
              <RotateCcw aria-hidden />
              {t("gold.drafts.reset")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setPrintRows(rows)} disabled={rows.length === 0}>
              <Printer aria-hidden />
              {t("gold.drafts.print_list")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setConfirmAll(true)}
              disabled={busy || rows.length === 0}
              data-testid="drafts-post-all"
            >
              <Check aria-hidden />
              {t("gold.drafts.post_all")}
            </Button>
          </span>
        }
      >
        {options ? (
          <div
            className="flex flex-wrap items-center gap-2 rounded-lg border p-2"
            role="group"
            aria-label={t("gold.drafts.report_box")}
            data-testid="drafts-options-panel"
          >
            <span className="text-small font-medium">{t("gold.drafts.report_box")}</span>
            <Button
              size="sm"
              variant={breakdown ? "default" : "outline"}
              aria-pressed={breakdown}
              onClick={() => setBreakdown(!breakdown)}
              data-testid="drafts-breakdown"
            >
              <Layers aria-hidden />
              {t("gold.drafts.by_breakdown")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setPrintRows(rows)}
              disabled={rows.length === 0}
              data-testid="drafts-make-report"
            >
              <Printer aria-hidden />
              {t("gold.drafts.make_report")}
            </Button>
            <span className="text-caption text-muted-foreground" data-testid="drafts-net">
              {t("gold.drafts.net_total")}: <AmountCell minor={draftsNet(rows)} />
            </span>
          </div>
        ) : null}
        {confirmAll ? (
          <div
            className="flex flex-wrap items-center gap-2 rounded-lg border p-2"
            role="alertdialog"
            aria-label={t("gold.drafts.post_all")}
            data-testid="drafts-post-all-ask"
          >
            <span className="text-small">
              {t("gold.drafts.post_all_ask", { count: fmt.number(String(rows.length)) })}
            </span>
            <Button
              size="sm"
              disabled={busy}
              onClick={() => {
                setConfirmAll(false);
                void run("post", rows);
              }}
            >
              {t("gold.drafts.post_all_yes")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirmAll(false)}>
              <X aria-hidden />
              {t("gold.drafts.cancel")}
            </Button>
          </div>
        ) : null}
        <QueryState
          pending={list.isPending}
          error={list.error ? errorText(list.error) : null}
          onRetry={() => list.refetch()}
          rows={4}
        >
          <DataTable
            viewKey="gold-drafts-1"
            testId="drafts-table"
            caption={t("gold.drafts.title")}
            columns={columns}
            rows={shown}
            rowId={(d) => (d as DraftLineRow).rowKey ?? d.id}
            searchText={(d) => `${d.party} ${d.note}`}
            emptyText={t("gold.drafts.empty")}
            selectable
            exportName="drafts"
            bulkActions={(picked, clear) => (
              <span className="flex flex-wrap gap-2">
                <DraftKeys
                  onKey={(action) => {
                    if (action === "print") setPrintRows(picked);
                    else if (!busy) void run(action, picked, clear);
                  }}
                />
                <Button size="sm" variant="ghost" onClick={clear}>
                  {t("gold.drafts.deselect")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setPrintRows(picked)}>
                  <Printer aria-hidden />
                  {t("gold.drafts.print_picked")} <kbd className="text-caption opacity-70">F8</kbd>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void run("discard", picked, clear)}
                  data-testid="drafts-discard-picked"
                >
                  <Ban aria-hidden />
                  {t("gold.drafts.discard_picked")} <kbd className="text-caption opacity-70">F7</kbd>
                </Button>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => void run("post", picked, clear)}
                  data-testid="drafts-post-picked"
                >
                  <Check aria-hidden />
                  {t("gold.drafts.post_picked")} <kbd className="text-caption opacity-70">F9</kbd>
                </Button>
              </span>
            )}
          />
        </QueryState>
      </Panel>
      {printRows ? (
        <PrintPortal>
          <table className="w-full text-sm text-black">
            <caption className="pb-2 text-start font-semibold">{t("gold.drafts.title")}</caption>
            <tbody>
              {printRows.map((d) => (
                <tr key={d.id} className="border-b">
                  <td className="py-1">{fmt.date(d.date)}</td>
                  <td className="py-1">{d.party ?? ""}</td>
                  <td className="py-1">{d.kinds.map(kindName).join(" / ")}</td>
                  <td className="py-1">{d.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </PrintPortal>
      ) : null}
    </Screen>
  );
}
