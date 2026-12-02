import type { InboxItem, InboxKind } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Badge,
  Button,
  EmptyState,
  QueryState,
  StatusChip,
  Tabs,
  TabsList,
  TabsTrigger,
  type Tone,
  useToast,
} from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, Check, Inbox, ShieldCheck, Sparkles, X } from "lucide-react";
import { useState } from "react";
import { iqdOf, useCoreMutation, useCoreQuery, useDynamicT, useErrorText, useStamp } from "../lib";
import { Screen } from "../ui";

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

/** Approvals, exceptions and assistant drafts waiting for a decision (UX-Blueprint inbox). */
export function InboxScreen() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const list = useCoreQuery("core.inbox.list", {});
  const resolve = useCoreMutation("core.inbox.resolve");
  const [tab, setTab] = useState<Tab>("all");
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

  const decide = (item: InboxItem, decision: "done" | "rejected") =>
    resolve.mutate(
      { id: item.id, decision },
      {
        onSuccess: () =>
          toast.add({ title: t(decision === "done" ? "core.inbox.approved" : "core.inbox.rejected"), type: "success" }),
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );

  const tabs: Tab[] = ["all", "approval", "exception", "ai_draft", "done"];
  return (
    <Screen title={t("core.inbox.title")} description={t("core.inbox.description")} wide={false}>
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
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
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
      >
        {shown.length === 0 ? (
          <EmptyState icon={Inbox} title={t("core.inbox.empty")}>
            {t("core.inbox.empty_hint")}
          </EmptyState>
        ) : (
          <ul className="flex flex-col divide-y rounded-xl border bg-card" data-testid="inbox-list">
            {shown.map((item) => (
              <li key={item.id} className="flex flex-col gap-3 p-4 md:flex-row md:items-center md:justify-between">
                <InboxLine item={item} />
                <div className="flex shrink-0 flex-wrap gap-2">
                  {item.doc_id ? (
                    <Button variant="ghost" size="sm" render={<Link to="/sales/$id" params={{ id: item.doc_id }} />}>
                      {t("core.inbox.open_doc")}
                    </Button>
                  ) : null}
                  {item.status === "open" ? (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => decide(item, "rejected")}
                        disabled={resolve.isPending}
                      >
                        <X aria-hidden />
                        {t(item.kind === "ai_draft" ? "core.inbox.discard" : "core.inbox.reject")}
                      </Button>
                      <Button size="sm" onClick={() => decide(item, "done")} disabled={resolve.isPending}>
                        <Check aria-hidden />
                        {t(
                          item.kind === "approval"
                            ? "core.inbox.approve"
                            : item.kind === "ai_draft"
                              ? "core.inbox.accept"
                              : "core.inbox.resolve",
                        )}
                      </Button>
                    </>
                  ) : (
                    <StatusChip tone={item.status === "done" ? "profit" : "loss"}>
                      {t(`core.inbox.status.${item.status}`)}
                    </StatusChip>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </Screen>
  );
}
