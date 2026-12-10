import {
  type Account,
  type AccountType,
  decIsZero,
  decSub,
  decSum,
  type DocType,
  type DocumentRow,
  intStr,
  isoDate,
  type LedgerLine,
  type Money,
} from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  cn,
  type DataColumn,
  DataTable,
  Input,
  NativeSelect,
  QueryState,
  StatusChip,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
} from "@sarbast/ui-kit";
import { useDraftClose, useDraftState } from "@sarbast/sdk";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronDown, FolderTree, Plus, Scale, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import {
  docPath,
  docStatusTone,
  docTypeKey,
  todayIso,
  useCoreMutation,
  useCoreQuery,
  useErrorText,
  useFieldErrors,
  useMoney,
} from "../lib";
import { Panel, Screen, SelectField, TextField, toMinor } from "../ui";

const DOC_TYPES: readonly DocType[] = ["sale", "purchase", "receipt", "payment", "transfer", "journal"];
const ACCOUNT_TYPES: readonly AccountType[] = ["asset", "liability", "equity", "income", "expense"];

function iqd(minor: string): Money {
  return { unit: "IQD", minor: intStr(minor) };
}

/** Every document in one list: type, number, party, amount, status and author. */
export function DocumentsScreen() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const list = useCoreQuery("core.document.list", {});
  const { status } = useSearch({ strict: false }) as { status?: string };

  const columns: DataColumn<DocumentRow>[] = [
    {
      id: "number",
      header: t("core.invoice.number"),
      cell: (r) => (
        <bdi dir="ltr" className="font-medium">
          {r.number}
        </bdi>
      ),
      sortValue: (r) => r.number,
    },
    { id: "type", header: t("core.money.kind"), cell: (r) => t(docTypeKey(r.type)), sortValue: (r) => r.type },
    { id: "date", header: t("core.invoice.date"), cell: (r) => fmt.date(r.date), sortValue: (r) => r.date },
    {
      id: "party",
      header: t("core.money.party"),
      cell: (r) => r.party_name || t("core.common.none"),
      sortValue: (r) => r.party_name,
    },
    {
      id: "amount",
      header: t("core.money.amount"),
      align: "end",
      cell: (r) => <Amount value={money.amount(r.amount)} />,
      sortValue: (r) => money.key(r.amount),
    },
    {
      id: "status",
      header: t("core.invoice.status"),
      cell: (r) => <StatusChip tone={docStatusTone[r.status]}>{t(`core.status.${r.status}`)}</StatusChip>,
      sortValue: (r) => r.status,
    },
    { id: "by", header: t("core.document.created_by"), cell: (r) => r.created_by, hideable: true },
  ];

  return (
    <Screen title={t("core.document.title")} description={t("core.document.description")}>
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={8}
      >
        <DataTable
          testId="document-table"
          caption={t("core.document.title")}
          columns={columns}
          rows={list.data ?? []}
          rowId={(r) => `${r.type}-${r.id}`}
          searchText={(r) => `${r.number} ${r.party_name} ${r.created_by}`}
          initialFacets={status ? { status } : {}}
          filters={[
            {
              id: "type",
              label: t("core.money.kind"),
              value: (r) => r.type,
              options: DOC_TYPES.map((d) => ({ value: d, label: t(docTypeKey(d)) })),
            },
            {
              id: "status",
              label: t("core.invoice.status"),
              value: (r) => r.status,
              options: (["draft", "posted", "void"] as const).map((s) => ({ value: s, label: t(`core.status.${s}`) })),
            },
          ]}
          initialSort={{ id: "date", desc: true }}
          onRowClick={(r) => {
            const path = docPath(r);
            if (path) navigate({ to: path });
          }}
          selectable
          bulkActions={(selected) => (
            <span className="text-small text-muted-foreground">
              {t("core.document.selected_total", {
                amount: money.amount(iqd(decSum(selected.map((s) => s.amount.minor)))),
              })}
            </span>
          )}
          emptyText={t("core.document.empty")}
        />
      </QueryState>
    </Screen>
  );
}

interface TreeNode {
  account: Account;
  children: TreeNode[];
}

function buildTree(accounts: readonly Account[]): TreeNode[] {
  const byParent = new Map<string | null, Account[]>();
  for (const a of accounts) byParent.set(a.parent_id, [...(byParent.get(a.parent_id) ?? []), a]);
  const make = (parent: string | null): TreeNode[] =>
    (byParent.get(parent) ?? [])
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((a) => ({ account: a, children: make(a.id) }));
  return make(null);
}

function TreeRows({
  nodes,
  depth,
  open,
  toggle,
  filter,
}: {
  nodes: TreeNode[];
  depth: number;
  open: Set<string>;
  toggle: (id: string) => void;
  filter: string;
}) {
  const t = useT();
  const money = useMoney();
  const matches = (n: TreeNode): boolean =>
    !filter || `${n.account.code} ${n.account.name}`.toLowerCase().includes(filter) || n.children.some(matches);
  return (
    <>
      {nodes.filter(matches).map((n) => {
        const a = n.account;
        const expanded = open.has(a.id) || !!filter;
        return (
          <FragmentRows key={a.id}>
            <TableRow className={cn(a.is_group && "bg-muted/40 font-medium")}>
              <TableCell>
                <span className="flex items-center gap-1.5" style={{ paddingInlineStart: `${depth * 1.25}rem` }}>
                  {a.is_group ? (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-expanded={expanded}
                      aria-label={t(expanded ? "core.account.collapse" : "core.account.expand", { name: a.name })}
                      onClick={() => toggle(a.id)}
                    >
                      <ChevronDown
                        aria-hidden
                        className={cn(
                          "transition-transform motion-reduce:transition-none",
                          !expanded && "ltr:-rotate-90 rtl:rotate-90",
                        )}
                      />
                    </Button>
                  ) : (
                    <span className="inline-block w-6" />
                  )}
                  <bdi dir="ltr" className="text-muted-foreground">
                    {a.code}
                  </bdi>
                  {a.is_group ? (
                    <span>{a.name}</span>
                  ) : (
                    <Link to="/ledger" search={{ account: a.id }} className="hover:text-brand-text hover:underline">
                      {a.name}
                    </Link>
                  )}
                </span>
              </TableCell>
              <TableCell className="hidden md:table-cell">{t(`core.account.type.${a.type}`)}</TableCell>
              <TableCell className="text-end">
                <Amount value={money.amount(a.balance)} />
              </TableCell>
            </TableRow>
            {a.is_group && expanded ? (
              <TreeRows nodes={n.children} depth={depth + 1} open={open} toggle={toggle} filter={filter} />
            ) : null}
          </FragmentRows>
        );
      })}
    </>
  );
}

function FragmentRows({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

/** Chart of accounts as an expandable tree with balances; leaves open the ledger. */
export function AccountsScreen() {
  const t = useT();
  const errorText = useErrorText();
  const list = useCoreQuery("core.account.list", {});
  const tree = useMemo(() => buildTree(list.data ?? []), [list.data]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [type, setType] = useState("");
  const toggle = (id: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const shown = type ? tree.filter((n) => n.account.type === type) : tree;

  return (
    <Screen
      title={t("core.account.title")}
      description={t("core.account.description")}
      actions={
        <>
          <Button
            variant="outline"
            onClick={() => setOpen(new Set((list.data ?? []).filter((a) => a.is_group).map((a) => a.id)))}
          >
            {t("core.account.expand_all")}
          </Button>
          <Button variant="outline" onClick={() => setOpen(new Set())}>
            {t("core.account.collapse_all")}
          </Button>
        </>
      }
    >
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={10}
      >
        <Panel>
          <div className="flex flex-wrap gap-2">
            <Input
              type="search"
              aria-label={t("kit.search")}
              placeholder={t("kit.search")}
              value={filter}
              onChange={(e) => setFilter(e.target.value.toLowerCase())}
              className="w-full md:w-64"
            />
            <div className="w-full md:w-48">
              <NativeSelect
                aria-label={t("core.account.type_label")}
                value={type}
                onChange={(e) => setType(e.target.value)}
              >
                <option value="">{t("kit.all")}</option>
                {ACCOUNT_TYPES.map((a) => (
                  <option key={a} value={a}>
                    {t(`core.account.type.${a}`)}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>
          {shown.length === 0 ? (
            <p className="flex items-center gap-2 py-6 text-muted-foreground">
              <FolderTree aria-hidden className="size-4" />
              {t("kit.no_results")}
            </p>
          ) : (
            <div className="overflow-x-auto" data-testid="account-tree">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("core.report.col.account")}</TableHead>
                    <TableHead className="hidden md:table-cell">{t("core.account.type_label")}</TableHead>
                    <TableHead className="text-end">{t("core.contact.balance")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TreeRows nodes={shown} depth={0} open={open} toggle={toggle} filter={filter} />
                </TableBody>
              </Table>
            </div>
          )}
        </Panel>
      </QueryState>
    </Screen>
  );
}

/** General ledger of one account with running balance. */
export function LedgerScreen() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const search = useSearch({ strict: false }) as { account?: string };
  const accounts = useCoreQuery("core.account.list", {});
  const leaves = (accounts.data ?? []).filter((a) => !a.is_group);
  const accountId = search.account ?? leaves[0]?.id ?? "";
  const ledger = useCoreQuery("core.ledger.get", { account_id: accountId }, !!accountId);
  const account = leaves.find((a) => a.id === accountId);

  const columns: DataColumn<LedgerLine>[] = [
    { id: "date", header: t("core.invoice.date"), cell: (r) => fmt.date(r.date), sortValue: (r) => r.date },
    {
      id: "doc",
      header: t("core.invoice.number"),
      cell: (r) => <bdi dir="ltr">{r.doc_no}</bdi>,
      sortValue: (r) => r.doc_no,
    },
    { id: "type", header: t("core.money.kind"), cell: (r) => t(docTypeKey(r.doc_type)), hideable: true },
    { id: "memo", header: t("core.journal.memo"), cell: (r) => <bdi dir="auto">{r.memo}</bdi>, hideable: true },
    {
      id: "debit",
      header: t("core.report.col.debit"),
      align: "end",
      cell: (r) => (decIsZero(r.debit.minor) ? null : <Amount value={money.amount(r.debit)} tone="debit" />),
    },
    {
      id: "credit",
      header: t("core.report.col.credit"),
      align: "end",
      cell: (r) => (decIsZero(r.credit.minor) ? null : <Amount value={money.amount(r.credit)} tone="credit" />),
    },
    {
      id: "balance",
      header: t("core.contact.balance"),
      align: "end",
      cell: (r) => <Amount value={money.amount(r.balance)} className="font-medium" />,
    },
  ];

  return (
    <Screen
      title={t("core.ledger.title")}
      description={account ? `${account.code} · ${account.name}` : t("core.ledger.description")}
    >
      <div className="w-full md:w-80">
        <SelectField
          label={t("core.report.col.account")}
          value={accountId}
          onChange={(v) => navigate({ to: "/ledger", search: { account: v } })}
          options={leaves.map((a) => ({ value: a.id, label: `${a.code} · ${a.name}` }))}
          testId="ledger-account"
        />
      </div>
      <QueryState
        pending={accounts.isPending || ledger.isPending}
        error={ledger.error ? errorText(ledger.error) : accounts.error ? errorText(accounts.error) : null}
        onRetry={() => ledger.refetch()}
        rows={8}
      >
        <DataTable
          testId="ledger-table"
          caption={t("core.ledger.title")}
          columns={columns}
          rows={ledger.data ?? []}
          rowId={(r) => `${r.doc_no}-${r.date}-${r.balance.minor}`}
          searchText={(r) => `${r.doc_no} ${r.memo}`}
          pageSize={25}
          emptyText={t("core.ledger.empty")}
        />
      </QueryState>
    </Screen>
  );
}

interface JLine {
  key: number;
  account: string;
  debit: string;
  credit: string;
}

/** Manual journal entry with live balance check; cannot post until debits equal credits. */
export function JournalScreen() {
  const t = useT();
  const money = useMoney();
  const toast = useToast();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const accounts = useCoreQuery("core.account.list", {});
  const post = useCoreMutation("core.journal.post");
  const server = useFieldErrors(post.error);
  const leaves = (accounts.data ?? []).filter((a) => !a.is_group);
  const closeDraft = useDraftClose();
  const [date, setDate] = useDraftState<string>("date", () => todayIso());
  const [memo, setMemo] = useDraftState("memo", "");
  const [lines, setLines] = useDraftState<JLine[]>("lines", [
    { key: 1, account: "", debit: "", credit: "" },
    { key: 2, account: "", debit: "", credit: "" },
  ]);
  const [tried, setTried] = useState(false);

  const minor = (v: string) => (v.trim() ? toMinor(v, "IQD") : intStr("0"));
  const dr = decSum(lines.map((l) => minor(l.debit) ?? "0"));
  const cr = decSum(lines.map((l) => minor(l.credit) ?? "0"));
  const diff = decSub(dr, cr);
  const balanced = decIsZero(diff) && !decIsZero(dr);
  const badNumber = lines.some((l) => minor(l.debit) === null || minor(l.credit) === null);
  const missingAccount = lines.some((l) => !l.account && (l.debit.trim() || l.credit.trim()));
  const setLine = (key: number, patch: Partial<JLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const submit = () => {
    setTried(true);
    const used = lines.filter((l) => l.account);
    if (!balanced || badNumber || missingAccount || used.length < 2) {
      toast.add({
        title: t(used.length < 2 ? "core.error.journal.two_lines" : "core.error.journal.unbalanced"),
        type: "error",
      });
      return;
    }
    post.mutate(
      {
        date: isoDate(date),
        memo,
        lines: used.map((l) => ({
          account_id: l.account,
          debit_minor: minor(l.debit) ?? intStr("0"),
          credit_minor: minor(l.credit) ?? intStr("0"),
        })),
      },
      {
        onSuccess: (done) => {
          toast.add({ title: t("core.journal.posted_toast", { number: done.number }), type: "success" });
          closeDraft();
          navigate({ to: "/documents" });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  return (
    <Screen
      title={t("core.journal.title")}
      description={t("core.journal.description")}
      actions={
        <Button onClick={submit} disabled={post.isPending} data-testid="journal-post">
          {t("core.invoice.post")}
        </Button>
      }
    >
      <Panel>
        <div className="grid gap-4 md:grid-cols-3">
          <TextField label={t("core.invoice.date")} type="date" value={date} onChange={setDate} required />
          <TextField className="md:col-span-2" label={t("core.journal.memo")} value={memo} onChange={setMemo} />
        </div>
      </Panel>
      <Panel
        title={t("core.invoice.lines")}
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              setLines((ls) => [
                ...ls,
                { key: Math.max(0, ...ls.map((l) => l.key)) + 1, account: "", debit: "", credit: "" },
              ])
            }
          >
            <Plus aria-hidden />
            {t("core.invoice.add_line")}
          </Button>
        }
      >
        <div className="overflow-x-auto">
          <Table className="min-w-[36rem]">
            <TableHeader>
              <TableRow>
                <TableHead className="w-1/2">{t("core.report.col.account")}</TableHead>
                <TableHead>{t("core.report.col.debit")}</TableHead>
                <TableHead>{t("core.report.col.credit")}</TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">{t("core.common.actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((l, n) => (
                <TableRow key={l.key}>
                  <TableCell>
                    <NativeSelect
                      aria-label={t("core.report.col.account")}
                      aria-invalid={tried && !l.account && (l.debit.trim() || l.credit.trim()) ? true : undefined}
                      value={l.account}
                      onChange={(e) => setLine(l.key, { account: e.target.value })}
                      data-testid={`journal-account-${n}`}
                    >
                      <option value="">{t("core.common.choose")}</option>
                      {leaves.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} · {a.name}
                        </option>
                      ))}
                    </NativeSelect>
                  </TableCell>
                  <TableCell>
                    <Input
                      aria-label={t("core.report.col.debit")}
                      aria-invalid={minor(l.debit) === null ? true : undefined}
                      inputMode="decimal"
                      dir="ltr"
                      className="text-end"
                      value={l.debit}
                      onChange={(e) =>
                        setLine(l.key, { debit: e.target.value, credit: e.target.value ? "" : l.credit })
                      }
                      data-testid={`journal-debit-${n}`}
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      aria-label={t("core.report.col.credit")}
                      aria-invalid={minor(l.credit) === null ? true : undefined}
                      inputMode="decimal"
                      dir="ltr"
                      className="text-end"
                      value={l.credit}
                      onChange={(e) => setLine(l.key, { credit: e.target.value, debit: e.target.value ? "" : l.debit })}
                      data-testid={`journal-credit-${n}`}
                    />
                  </TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("core.invoice.remove_line")}
                      title={t("core.invoice.remove_line")}
                      disabled={lines.length <= 2}
                      onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow className="font-semibold">
                <TableCell>{t("core.report.col.total")}</TableCell>
                <TableCell>
                  <Amount value={money.amount(iqd(dr))} />
                </TableCell>
                <TableCell>
                  <Amount value={money.amount(iqd(cr))} />
                </TableCell>
                <TableCell />
              </TableRow>
            </TableFooter>
          </Table>
        </div>
        <div
          role="status"
          data-testid="journal-balance"
          className={cn(
            "flex items-center gap-2 rounded-lg p-3 text-small font-medium",
            balanced ? "bg-profit/10 text-profit" : "bg-warning/10 text-warning",
          )}
        >
          <Scale aria-hidden className="size-4" />
          {balanced
            ? t("core.journal.balanced")
            : t("core.journal.difference", { amount: money.amount(iqd(diff.startsWith("-") ? diff.slice(1) : diff)) })}
        </div>
        {server.lines ? (
          <p role="alert" className="text-small text-destructive">
            {server.lines}
          </p>
        ) : null}
      </Panel>
    </Screen>
  );
}
