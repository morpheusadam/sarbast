import type { Party, SmsMessage } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, QueryState, StatusChip, Textarea, useToast } from "@sarbast/ui-kit";
import { fillTemplate, smsHref, smsParts } from "@sotun/kit";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { FormDialog, Panel, Screen } from "../ui";
import { NotebookPanel } from "./notebook";
import { OccasionsPanel } from "./occasions";

function useFail() {
  const toast = useToast();
  const errorText = useErrorText();
  return (e: unknown) => toast.add({ title: errorText(e), type: "error" });
}

/** How many messages the carrier will count the text as. */
function PartsHint({ body }: { body: string }) {
  const t = useT();
  const fmt = useFormat();
  const { length, parts } = smsParts(body);
  return (
    <span className="text-small text-muted-foreground">
      {t("core.sms.parts", { length: fmt.number(length), parts: fmt.number(parts) })}
    </span>
  );
}

function MessageForm({ party, initial, onClose }: { party: Party; initial: string; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const fail = useFail();
  const queue = useCoreMutation("core.sms.queue");
  const [body, setBody] = useState(initial);
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("core.sms.write", { name: party.name })}
      description={t("core.sms.write_description")}
      submitLabel={t("core.sms.queue")}
      pending={queue.isPending}
      onSubmit={() =>
        queue.mutate(
          { party_id: party.id, body: body.trim() },
          {
            onSuccess: () => {
              toast.add({ title: t("core.sms.queued_toast"), type: "success" });
              onClose();
            },
            onError: fail,
          },
        )
      }
      testId="sms-dialog"
    >
      <Textarea aria-label={t("core.sms.text")} rows={5} value={body} onChange={(e) => setBody(e.target.value)} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PartsHint body={body} />
        <a href={smsHref(party.phone, body)} className="text-small text-brand-text hover:underline">
          {t("core.sms.open_phone")}
        </a>
      </div>
    </FormDialog>
  );
}

/** The balance message for one contact, from the saved template or the built-in text. */
export function MessageDialog({ party, balance, onClose }: { party: Party; balance: string; onClose: () => void }) {
  const t = useT();
  const template = useCoreQuery("core.sms.template", {});
  if (template.isPending) return null;
  const values = { name: party.name, balance };
  const saved = template.data?.body;
  const initial = saved ? fillTemplate(saved, values) : t("core.sms.default_text", values);
  return <MessageForm party={party} initial={initial} onClose={onClose} />;
}

function TemplatePanel({ saved }: { saved: string }) {
  const t = useT();
  const toast = useToast();
  const fail = useFail();
  const save = useCoreMutation("core.sms.set_template");
  const [body, setBody] = useState(saved || t("core.sms.default_text", { name: "{name}", balance: "{balance}" }));
  return (
    <Panel testId="sms-template">
      <h2 className="mb-1 font-medium">{t("core.sms.template")}</h2>
      <p className="mb-2 text-small text-muted-foreground">
        {t("core.sms.template_hint", { name: "{name}", balance: "{balance}" })}
      </p>
      <Textarea aria-label={t("core.sms.template")} rows={3} value={body} onChange={(e) => setBody(e.target.value)} />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <PartsHint body={body} />
        <Button
          variant="outline"
          disabled={save.isPending}
          onClick={() =>
            save.mutate(
              { body: body.trim() },
              { onSuccess: () => toast.add({ title: t("core.sms.template_saved"), type: "success" }), onError: fail },
            )
          }
        >
          {t("core.common.save")}
        </Button>
      </div>
    </Panel>
  );
}

function Message({ message }: { message: SmsMessage }) {
  const t = useT();
  const fmt = useFormat();
  const fail = useFail();
  const mark = useCoreMutation("core.sms.set_status");
  const set = (status: "sent" | "cancelled") => mark.mutate({ id: message.id, status }, { onError: fail });
  const waiting = message.status === "queued";
  return (
    <li className="flex flex-col gap-2 border-b border-border py-3 last:border-0" data-testid="sms-row">
      <div className="flex flex-wrap items-center gap-2">
        <Link to="/contacts/$id" params={{ id: message.party_id }} className="font-medium hover:underline">
          {message.party_name}
        </Link>
        <bdi dir="ltr" className="text-small text-muted-foreground">
          {message.phone}
        </bdi>
        <span className="text-small text-muted-foreground">{fmt.date(message.created_on)}</span>
        <StatusChip tone={waiting ? "warning" : message.status === "sent" ? "posted" : "neutral"}>
          {t(`core.sms.status.${message.status}`)}
        </StatusChip>
      </div>
      <p className="whitespace-pre-wrap">{message.body}</p>
      {waiting ? (
        <div className="flex flex-wrap items-center gap-2">
          <a href={smsHref(message.phone, message.body)} className="text-brand-text hover:underline">
            {t("core.sms.open_phone")}
          </a>
          <Button variant="outline" disabled={mark.isPending} onClick={() => set("sent")}>
            {t("core.sms.mark_sent")}
          </Button>
          <Button variant="ghost" disabled={mark.isPending} onClick={() => set("cancelled")}>
            {t("core.sms.cancel")}
          </Button>
        </div>
      ) : null}
    </li>
  );
}

function MessageList({ title, items, testId }: { title: string; items: SmsMessage[]; testId: string }) {
  const t = useT();
  return (
    <Panel testId={testId}>
      <h2 className="font-medium">{title}</h2>
      {items.length ? (
        <ul>
          {items.map((m) => (
            <Message key={m.id} message={m} />
          ))}
        </ul>
      ) : (
        <p className="py-3 text-muted-foreground">{t("core.sms.empty")}</p>
      )}
    </Panel>
  );
}

/** The message queue (TP-013), the sent list (TP-012) and the balance template. */
export function MessagesScreen() {
  const t = useT();
  const errorText = useErrorText();
  const list = useCoreQuery("core.sms.list", {});
  const template = useCoreQuery("core.sms.template", {});
  const rows = list.data ?? [];
  const waiting = rows.filter((m) => m.status === "queued");
  const done = rows.filter((m) => m.status !== "queued");
  return (
    <Screen title={t("core.nav.messages")}>
      <QueryState
        pending={list.isPending || template.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={4}
      >
        <MessageList title={t("core.sms.queue_title")} items={waiting} testId="sms-queue" />
        <MessageList title={t("core.sms.sent_title")} items={done} testId="sms-sent" />
        <TemplatePanel saved={template.data?.body ?? ""} />
        <NotebookPanel />
        <OccasionsPanel />
      </QueryState>
    </Screen>
  );
}
