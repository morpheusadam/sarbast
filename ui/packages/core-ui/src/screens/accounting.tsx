import { type Account } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  cn,
  Input,
  NativeSelect,
  QueryState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@sarbast/ui-kit";
import { Link, useSearch } from "@tanstack/react-router";
import { ChevronDown, Coins, FolderTree, Pencil, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { useCoreQuery, useErrorText, useMoney } from "../lib";
import { Panel, Screen } from "../ui";
import { ACCOUNT_TYPES, AccountDialog, CurrenciesDialog } from "./accounting-forms";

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
  onEdit,
}: {
  nodes: TreeNode[];
  depth: number;
  open: Set<string>;
  toggle: (id: string) => void;
  filter: string;
  onEdit: (account: Account) => void;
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
            <TableRow className={cn(a.is_group && "bg-muted/40 font-medium", a.active === false && "opacity-60")}>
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
              <TableCell className="w-10">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`${t("core.account.edit")}: ${a.name}`}
                  onClick={() => onEdit(a)}
                >
                  <Pencil aria-hidden />
                </Button>
              </TableCell>
            </TableRow>
            {a.is_group && expanded ? (
              <TreeRows
                nodes={n.children}
                depth={depth + 1}
                open={open}
                toggle={toggle}
                filter={filter}
                onEdit={onEdit}
              />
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
  // Menu leaves: ?view=bank|box starts the tree filtered to the bank or cash accounts.
  const { view } = useSearch({ strict: false }) as { view?: string };
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState(view === "bank" ? t("core.coa.bank") : view === "box" ? t("core.coa.cash") : "");
  const [type, setType] = useState("");
  const [editing, setEditing] = useState<{ account: Account | null } | null>(null);
  const [currencies, setCurrencies] = useState(false);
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
          <Button onClick={() => setEditing({ account: null })} data-testid="account-add">
            <Plus aria-hidden />
            {t("core.account.new")}
          </Button>
          <Button variant="outline" onClick={() => setCurrencies(true)} data-testid="currencies-open">
            <Coins aria-hidden />
            {t("core.currency.title")}
          </Button>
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
                    <TableHead>
                      <span className="sr-only">{t("core.account.edit")}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TreeRows
                    nodes={shown}
                    depth={0}
                    open={open}
                    toggle={toggle}
                    filter={filter}
                    onEdit={(a) => setEditing({ account: a })}
                  />
                </TableBody>
              </Table>
            </div>
          )}
        </Panel>
      </QueryState>
      {editing ? (
        <AccountDialog account={editing.account} accounts={list.data ?? []} onClose={() => setEditing(null)} />
      ) : null}
      {currencies ? <CurrenciesDialog onClose={() => setCurrencies(false)} /> : null}
    </Screen>
  );
}
