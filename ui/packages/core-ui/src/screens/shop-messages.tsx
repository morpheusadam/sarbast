/**
 * The shop edition's messages screen: what is waiting, what went and what did not. With an SMS
 * panel set up they leave by themselves; without one, one tap opens the same text in the phone's
 * SMS app or WhatsApp.
 */
import type { SmsLogRow } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, EmptyState, QueryState, StatusChip, Tabs, TabsList, TabsTrigger, useToast } from "@sarbast/ui-kit";
import { smsHref } from "@sotun/kit";
import { Link } from "@tanstack/react-router";
import { MessageSquare, Settings2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { Panel, Screen } from "../ui";

const FILTERS = ["waiting", "failed", "sent", "all"] as const;
type Filter = (typeof FILTERS)[number];
const STEP = 50;
const LINK = "inline-flex min-h-touch items-center rounded-md border border-border px-3 text-small hover:bg-muted";

export function ShopMessagesScreen() {
  const t = useT();
  const fmt = useFormat();
  const errorText = useErrorText();
  const [filter, setFilter] = useState<Filter>("waiting");
  const [limit, setLimit] = useState(STEP);
  const config = useCoreQuery("core.sms.config", {});
  const log = useCoreQuery("core.sms.log", { ...(filter === "all" ? {} : { status: filter }), limit });
  const sweep = useCoreMutation("core.sms.sweep");
  // write what is due now, once per visit; a failure only means the list is a few minutes old
  const swept = useRef(false);
  const run = sweep.mutate;
  useEffect(() => {
    if (swept.current) return;
    swept.current = true;
    run({});
  }, [run]);
  const ready = config.data?.ready === true;
  const rows = log.data?.rows ?? [];
  return (
    <Screen
      title={t("core.nav.messages")}
      description={t("core.sms.shop.description")}
      actions={
        <Link to="/settings/$section" params={{ section: "sms" }} className={`${LINK} gap-2`}>
          <Settings2 aria-hidden className="size-4" />
          {t("core.sms.shop.settings")}
        </Link>
      }
    >
      {config.data ? (
        <p className="rounded-lg bg-muted/50 p-3 text-small" data-testid="sms-mode">
          {ready
            ? t("core.sms.shop.by_panel", { panel: t(`core.sms.provider.${config.data.provider}`) })
            : t("core.sms.shop.by_phone")}
        </p>
      ) : null}
      <Tabs
        value={filter}
        onValueChange={(v) => {
          setFilter(v as Filter);
          setLimit(STEP);
        }}
      >
        <TabsList>
          {FILTERS.map((f) => (
            <TabsTrigger key={f} value={f}>
              {t(`core.sms.shop.filter.${f}`)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <QueryState
        pending={log.isPending}
        error={log.error ? errorText(log.error) : null}
        onRetry={() => log.refetch()}
        rows={4}
      >
        {rows.length ? (
          <Panel testId="sms-log">
            <ul>
              {rows.map((m) => (
                <Row key={m.id} message={m} ready={ready} />
              ))}
            </ul>
            {(log.data?.total ?? 0) > rows.length ? (
              <Button variant="outline" onClick={() => setLimit(limit + STEP)}>
                {t("core.sms.shop.more", { count: fmt.number((log.data?.total ?? 0) - rows.length) })}
              </Button>
            ) : null}
          </Panel>
        ) : (
          <EmptyState icon={MessageSquare} title={t(`core.sms.shop.empty.${filter}`)} />
        )}
      </QueryState>
    </Screen>
  );
}

function Row({ message, ready }: { message: SmsLogRow; ready: boolean }) {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const mark = useCoreMutation("core.sms.set_status");
  const send = useCoreMutation("core.sms.send");
  const stop = useCoreMutation("core.sms.opt_out");
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  const waiting = message.status === "queued";
  // a sign-up code's row carries no code, so there is nothing to send again
  const open = waiting || (message.status === "failed" && message.event !== "otp");
  const tone = message.status === "sent" ? "posted" : message.status === "cancelled" ? "neutral" : "warning";
  const whatsapp = message.international
    ? `https://wa.me/${message.international.slice(1)}?text=${encodeURIComponent(message.body)}`
    : "";
  return (
    <li className="flex flex-col gap-2 border-b border-border py-3 last:border-0" data-testid="sms-row">
      <div className="flex flex-wrap items-center gap-2">
        {message.party_id ? (
          <Link to="/contacts/$id" params={{ id: message.party_id }} className="font-medium hover:underline">
            {message.party_name}
          </Link>
        ) : null}
        <bdi dir="ltr" className="text-small text-muted-foreground">
          {message.phone}
        </bdi>
        <StatusChip tone={tone}>{t(`core.sms.status.${message.status}`)}</StatusChip>
        <span className="ms-auto text-small text-muted-foreground">
          {message.event ? `${t(`core.sms.event.${message.event}`)} · ` : ""}
          {fmt.date(message.created_at.slice(0, 10))}
        </span>
      </div>
      <p className="whitespace-pre-wrap">{message.body}</p>
      {message.error ? <p className="text-small text-destructive">{t(`core.sms.problem.${message.error}`)}</p> : null}
      {open ? (
        <div className="flex flex-wrap items-center gap-2">
          {ready && !message.opted_out ? (
            <Button
              disabled={send.isPending}
              onClick={() => send.mutate({ id: message.id }, { onError: fail })}
              data-testid="sms-send"
            >
              {t(waiting ? "core.sms.shop.send_now" : "core.sms.shop.retry")}
            </Button>
          ) : null}
          {message.opted_out ? null : (
            <a href={smsHref(message.phone, message.body)} className={LINK}>
              {t("core.sms.open_phone")}
            </a>
          )}
          {whatsapp && !message.opted_out ? (
            <a href={whatsapp} target="_blank" rel="noreferrer" className={LINK}>
              {t("core.sms.shop.whatsapp")}
            </a>
          ) : null}
          {waiting ? (
            <>
              <Button
                variant="outline"
                disabled={mark.isPending}
                onClick={() => mark.mutate({ id: message.id, status: "sent" }, { onError: fail })}
              >
                {t("core.sms.mark_sent")}
              </Button>
              <Button
                variant="ghost"
                disabled={mark.isPending}
                onClick={() => mark.mutate({ id: message.id, status: "cancelled" }, { onError: fail })}
              >
                {t("core.sms.cancel")}
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
      {message.party_id ? (
        <button
          type="button"
          className="min-h-touch self-start text-small text-muted-foreground hover:underline"
          disabled={stop.isPending}
          onClick={() => stop.mutate({ party_id: message.party_id, off: !message.opted_out }, { onError: fail })}
        >
          {t(message.opted_out ? "core.sms.shop.allow" : "core.sms.shop.stop")}
        </button>
      ) : null}
    </li>
  );
}
