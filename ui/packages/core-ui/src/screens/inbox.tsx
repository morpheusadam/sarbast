import type { InboxItem, InboxKind } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Badge,
  Button,
  cn,
  EmptyState,
  isTypingTarget,
  Kbd,
  KEYS,
  matchKey,
  QueryState,
  StatusChip,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsList,
  TabsTrigger,
  type Tone,
  useToast,
} from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, ArrowRight, Check, Inbox, Pencil, ShieldCheck, Sparkles, X } from "lucide-react";
import { useEffect, useState } from "react";
import { iqdOf, useCoreMutation, useCoreQuery, useDynamicT, useErrorText, useMoney, useStamp } from "../lib";
import { Screen } from "../ui";
import { PortalWaiting } from "./portal-waiting";

const kindIcon = { approval: ShieldCheck, exception: AlertTriangle, ai_draft: Sparkles } as const;
const kindTone: Record<InboxKind, Tone> = { approval: "info", exception: "warning", ai_draft: "brand" };

/** Sentence for an inbox item: server code + params, translated and formatted here. */
export function useInboxText(): (item: InboxItem) => string {
  const dyn = useDynamicT();
  const fmt = useFormat();
  return (item) => {
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(item.params)) {
      if (k === "amount") params[k] = fmt.money(iqdOf(v));
      else if (k === "count" || k === "pct") params[k] = fmt.number(v);
      else params[k] = v;
    }
    return dyn(`core.inbox.code.${item.code}`, params);
  };
}

/** One inbox entry: icon, sentence, kind and time. */
export function InboxLine({ item }: { item: InboxItem }) {
  const t = useT();
  const text = useInboxText();
  const stamp = useStamp();
  const Icon = kindIcon[item.kind];
  return (
    <div className="flex items-start gap-3">
      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Icon aria-hidden className="size-4" />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-small font-medium">{text(item)}</span>
        <span className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
          <StatusChip tone={kindTone[item.kind]}>{t(`core.inbox.kind.${item.kind}`)}</StatusChip>
          {stamp(item.created_at)}
        </span>
      </span>
    </div>
  );
}

type Tab = "all" | InboxKind | "done";

/** The posted entry an item points at: its debit and credit lines. */
function EntryPreview({ id }: { id: string }) {
  const t = useT();
  const money = useMoney();
  const errorText = useErrorText();
  const entry = useCoreQuery("core.journal.get", { entry_id: id });
  return (
    <QueryState
      pending={entry.isPending}
      error={entry.error ? errorText(entry.error) : null}
      onRetry={() => entry.refetch()}
      rows={3}
    >
      {entry.data ? (
        <section className="flex flex-col gap-2" data-testid="inbox-entry">
          <div className="text-small font-semibold">
            <bdi dir="ltr">{entry.data.number}</bdi>
            {entry.data.memo ? ` · ${entry.data.memo}` : ""}
          </div>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("core.document.line_account")}</TableHead>
                  <TableHead className="text-end">{t("core.document.line_debit")}</TableHead>
                  <TableHead className="text-end">{t("core.document.line_credit")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entry.data.lines.map((l, n) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: lines of a posted entry never move
                  <TableRow key={`${l.account}-${n}`}>
                    <TableCell>{l.account}</TableCell>
                    <TableCell className="text-end tabular-nums">
                      {l.debit.minor !== "0" ? <Amount value={money.amount(l.debit)} /> : null}
                    </TableCell>
                    <TableCell className="text-end tabular-nums">
                      {l.credit.minor !== "0" ? <Amount value={money.amount(l.credit)} /> : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      ) : null}
    </QueryState>
  );
}

/** The document an item points at, read from the server: what would be approved. */
function LinkedDocument({ id }: { id: string }) {
  const t = useT();
  const fmt = useFormat();
  const doc = useCoreQuery("core.invoice.get", { id });
  // Not an invoice: the item may point at a posted journal entry, shown as its debit and credit lines.
  if (doc.error) return <EntryPreview id={id} />;
  return (
    <QueryState pending={doc.isPending} error={null} onRetry={() => doc.refetch()} rows={3}>
      {doc.data ? (
        <section className="flex flex-col gap-2" data-testid="inbox-document">
          <div className="flex flex-wrap items-center justify-between gap-2 text-small">
            <span className="font-semibold">
              <bdi dir="ltr">{doc.data.number}</bdi> · {doc.data.party_name}
            </span>
            <StatusChip tone={doc.data.status === "draft" ? "warning" : "posted"}>
              {t(`core.inbox.doc_status.${doc.data.status === "draft" ? "draft" : "posted"}`)}
            </StatusChip>
          </div>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("core.invoice.item")}</TableHead>
                  <TableHead className="text-end">{t("core.invoice.qty")}</TableHead>
                  <TableHead className="text-end">{t("core.inbox.line_total")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {doc.data.lines.map((l, n) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: lines of a read-only document never move
                  <TableRow key={`${l.item_id}-${n}`}>
                    <TableCell>{l.item_name}</TableCell>
                    <TableCell className="text-end tabular-nums">{fmt.number(l.qty)}</TableCell>
                    <TableCell className="text-end tabular-nums">{fmt.money(l.total)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="flex justify-between text-small font-semibold">
            <span>{t("core.inbox.doc_total")}</span>
            <span className="tabular-nums">{fmt.money(doc.data.total)}</span>
          </div>
        </section>
      ) : null}
    </QueryState>
  );
}

/** Approvals, exceptions and assistant drafts: list on the start side, the chosen one beside it. */
export function InboxScreen() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const text = useInboxText();
  const list = useCoreQuery("core.inbox.list", {});
  const resolve = useCoreMutation("core.inbox.resolve");
  const resolveMany = useCoreMutation("core.inbox.resolve_many");
  const [tab, setTab] = useState<Tab>("all");
  const [picked, setPicked] = useState<string | null>(null);
  const items = list.data ?? [];
  const open = items.filter((i) => i.status === "open");
  const count = (k: Tab) =>
    k === "all" ? open.length : k === "done" ? items.length - open.length : open.filter((i) => i.kind === k).length;
  const shown =
    tab === "all"
      ? open
      : tab === "done"
        ? items.filter((i) => i.status !== "open")
        : open.filter((i) => i.kind === tab);
  // On a wide screen the first item is shown without a click; on a phone only a tapped one.
  const current = shown.find((i) => i.id === picked) ?? shown[0];
  const tapped = shown.some((i) => i.id === picked);

  const decide = (item: InboxItem, decision: "done" | "rejected") => {
    if (resolve.isPending) return;
    // The next item takes the place of the decided one, so the list can be worked through by keyboard.
    const at = shown.findIndex((i) => i.id === item.id);
    const after = shown[at + 1] ?? shown[at - 1];
    resolve.mutate(
      { id: item.id, decision },
      {
        onSuccess: () => {
          setPicked(tapped && after ? after.id : null);
          toast.add({ title: t(decision === "done" ? "core.inbox.approved" : "core.inbox.rejected"), type: "success" });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  // "Approve all rule matches": the open approvals that share the picked item's rule.
  const rule = current?.kind === "approval" && current.status === "open" ? current.code : null;
  const matches = rule ? open.filter((i) => i.kind === "approval" && i.code === rule).length : 0;
  const approveAll = () => {
    if (!rule || resolveMany.isPending) return;
    resolveMany.mutate(
      { code: rule, decision: "done" },
      {
        onSuccess: (r) => {
          setPicked(null);
          toast.add({ title: t("core.inbox.approved_many", { count: String(r.resolved) }), type: "success" });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (matchKey(e, "post")) {
        if (current?.status === "open") {
          e.preventDefault();
          decide(current, "done");
        }
        return;
      }
      if (matchKey(e, "close") && tapped) {
        setPicked(null);
        return;
      }
      if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.target instanceof HTMLElement && e.target.closest('[role="tablist"]')) return;
      const at = shown.findIndex((i) => i.id === current?.id);
      const next = shown[at + (e.key === "ArrowDown" ? 1 : -1)];
      if (!next) return;
      e.preventDefault();
      setPicked(next.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const tabs: Tab[] = ["all", "approval", "exception", "ai_draft", "done"];
  return (
    <Screen title={t("core.inbox.title")} description={t("core.inbox.description")}>
      <PortalWaiting />
      <Tabs
        value={tab}
        onValueChange={(v) => {
          setTab(v as Tab);
          setPicked(null);
        }}
      >
        <TabsList className="w-full justify-start overflow-x-auto">
          {tabs.map((k) => (
            <TabsTrigger key={k} value={k} className="gap-1.5">
              {t(`core.inbox.tab.${k}`)}
              <Badge variant="secondary" className="tabular-nums">
                <bdi dir="ltr">{count(k)}</bdi>
              </Badge>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {matches > 1 ? (
        <div>
          <Button
            variant="outline"
            onClick={approveAll}
            disabled={resolveMany.isPending}
            data-testid="inbox-approve-all"
          >
            <Check aria-hidden className="size-4" />
            {t("core.inbox.approve_all", { count: String(matches) })}
          </Button>
        </div>
      ) : null}
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
      >
        {!current ? (
          <EmptyState icon={Inbox} title={t("core.inbox.empty")}>
            {t("core.inbox.empty_hint")}
          </EmptyState>
        ) : (
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,22rem)_1fr]">
            <ul
              className={cn("flex-col divide-y rounded-xl border bg-card lg:flex", tapped ? "hidden" : "flex")}
              data-testid="inbox-list"
            >
              {shown.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => setPicked(item.id)}
                    aria-current={item.id === current.id ? "true" : undefined}
                    className={cn(
                      "w-full cursor-pointer p-3 text-start hover:bg-muted/60",
                      item.id === current.id && "lg:bg-accent",
                    )}
                  >
                    <InboxLine item={item} />
                  </button>
                </li>
              ))}
            </ul>
            <article
              className={cn("flex-col gap-4 rounded-xl border bg-card p-4 lg:flex", tapped ? "flex" : "hidden")}
              data-testid="inbox-detail"
            >
              <Button variant="ghost" size="sm" className="self-start lg:hidden" onClick={() => setPicked(null)}>
                <ArrowRight aria-hidden className="ltr:rotate-180" />
                {t("core.setup.back")}
              </Button>
              <header className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusChip tone={kindTone[current.kind]}>{t(`core.inbox.kind.${current.kind}`)}</StatusChip>
                  {current.status !== "open" ? (
                    <StatusChip tone={current.status === "done" ? "profit" : "loss"}>
                      {t(`core.inbox.status.${current.status}`)}
                    </StatusChip>
                  ) : null}
                </div>
                <h2 className="text-body font-semibold">{text(current)}</h2>
              </header>
              {current.doc_id ? <LinkedDocument key={current.doc_id} id={current.doc_id} /> : null}
              <footer className="flex flex-wrap justify-end gap-2">
                {current.doc_id ? (
                  <Button variant="ghost" render={<Link to="/sales/$id" params={{ id: current.doc_id }} />}>
                    <Pencil aria-hidden />
                    {t("core.inbox.open_doc")}
                  </Button>
                ) : null}
                {current.status === "open" ? (
                  <>
                    <Button variant="outline" onClick={() => decide(current, "rejected")} disabled={resolve.isPending}>
                      <X aria-hidden />
                      {t(current.kind === "ai_draft" ? "core.inbox.discard" : "core.inbox.reject")}
                    </Button>
                    <Button onClick={() => decide(current, "done")} disabled={resolve.isPending}>
                      <Check aria-hidden />
                      {t(
                        current.kind === "approval"
                          ? "core.inbox.approve"
                          : current.kind === "ai_draft"
                            ? "core.inbox.accept"
                            : "core.inbox.resolve",
                      )}
                      <Kbd className="hidden md:inline-flex">{KEYS.post.label}</Kbd>
                    </Button>
                  </>
                ) : null}
              </footer>
            </article>
          </div>
        )}
      </QueryState>
    </Screen>
  );
}
