/** Settings of the shop's text messages: the SMS panel, the automatic messages and their texts. */
import type { SmsConfig, SmsEvent, SmsProviderCode } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, QueryState, Switch, Textarea, useToast } from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { Panel, SelectField, TextField } from "../ui";
import { TemplatePanel } from "./messages";

const PROVIDERS: readonly SmsProviderCode[] = ["kavenegar", "ippanel", "smsir", "melipayamak"];
const WORDS = ["name", "shop", "amount", "number", "date"] as const;

function useFail() {
  const toast = useToast();
  const errorText = useErrorText();
  return (e: unknown) => toast.add({ title: errorText(e), type: "error" });
}

export function SmsSection() {
  const t = useT();
  const errorText = useErrorText();
  const config = useCoreQuery("core.sms.config", {});
  const events = useCoreQuery("core.sms.events", {});
  const balance = useCoreQuery("core.sms.template", {});
  const error = config.error ?? events.error;
  return (
    <QueryState
      pending={config.isPending || events.isPending || balance.isPending}
      error={error ? errorText(error) : null}
      onRetry={() => {
        void config.refetch();
        void events.refetch();
      }}
      rows={6}
    >
      {config.data ? <PanelAccount saved={config.data} /> : null}
      <Panel title={t("core.sms.auto.title")} testId="sms-events">
        <p className="text-small text-muted-foreground">{t("core.sms.auto.hint")}</p>
        <ul>
          {events.data?.map((e) => (
            <EventRow key={e.key} event={e} provider={config.data?.provider} />
          ))}
        </ul>
      </Panel>
      <TemplatePanel kind="balance" saved={balance.data?.body ?? ""} />
      <Link to="/messages" className="min-h-touch self-start text-brand-text hover:underline">
        {t("core.sms.auto.log")}
      </Link>
    </QueryState>
  );
}

function PanelAccount({ saved }: { saved: SmsConfig }) {
  const t = useT();
  const toast = useToast();
  const fail = useFail();
  const save = useCoreMutation("core.sms.config_save");
  const test = useCoreMutation("core.sms.test");
  const [v, setV] = useState(saved);
  const [key, setKey] = useState("");
  const [phone, setPhone] = useState("");
  const set = (next: Partial<SmsConfig>) => setV((now) => ({ ...now, ...next }));
  const hint = v.provider === saved.provider ? saved.key_hint : "";
  const password = v.provider === "melipayamak";
  const number = (x: string) => Number.parseInt(x || "0", 10) || 0;
  const submit = () => {
    const fields = {
      enabled: v.enabled,
      provider: v.provider,
      username: v.username,
      sender: v.sender,
      from_hour: v.from_hour,
      to_hour: v.to_hour,
      days_before: v.days_before,
    };
    save.mutate(
      { ...fields, ...(key.trim() ? { key: key.trim() } : {}) },
      {
        onSuccess: (next) => {
          setV(next);
          setKey("");
          toast.add({ title: t("core.sms.panel.saved"), type: "success" });
        },
        onError: fail,
      },
    );
  };
  return (
    <Panel title={t("core.sms.panel.title")} testId="sms-panel">
      <p className="rounded-lg bg-muted/50 p-3 text-small">{t("core.sms.panel.cost")}</p>
      <label className="flex min-h-touch items-center justify-between gap-3">
        <span className="font-medium">{t("core.sms.panel.enabled")}</span>
        <Switch checked={v.enabled} onCheckedChange={(on) => set({ enabled: on })} data-testid="sms-enabled" />
      </label>
      <div className="grid gap-3 md:grid-cols-2">
        <SelectField
          label={t("core.sms.panel.provider")}
          value={v.provider}
          onChange={(x) => set({ provider: x as SmsProviderCode })}
          options={PROVIDERS.map((p) => ({ value: p, label: t(`core.sms.provider.${p}`) }))}
        />
        {password ? (
          <TextField
            label={t("core.sms.panel.username")}
            value={v.username}
            onChange={(username) => set({ username })}
            dir="ltr"
          />
        ) : null}
        <TextField
          type="password"
          dir="ltr"
          label={t(password ? "core.sms.panel.password" : "core.sms.panel.key")}
          hint={hint ? t("core.sms.panel.key_saved", { key: hint }) : t("core.sms.panel.key_hint")}
          value={key}
          onChange={setKey}
          testId="sms-key"
        />
        <TextField
          label={t("core.sms.panel.sender")}
          hint={t("core.sms.panel.sender_hint")}
          value={v.sender}
          onChange={(sender) => set({ sender })}
          dir="ltr"
          testId="sms-sender"
        />
        <TextField
          label={t("core.sms.panel.from_hour")}
          value={String(v.from_hour)}
          onChange={(x) => set({ from_hour: number(x) })}
          inputMode="numeric"
          dir="ltr"
        />
        <TextField
          label={t("core.sms.panel.to_hour")}
          value={String(v.to_hour)}
          onChange={(x) => set({ to_hour: number(x) })}
          inputMode="numeric"
          dir="ltr"
        />
        <TextField
          label={t("core.sms.panel.days_before")}
          value={String(v.days_before)}
          onChange={(x) => set({ days_before: number(x) })}
          inputMode="numeric"
          dir="ltr"
        />
      </div>
      <Button className="self-start" disabled={save.isPending} onClick={submit} data-testid="sms-save">
        {t("core.common.save")}
      </Button>
      {saved.ready ? (
        <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
          <TextField
            className="md:w-64"
            label={t("core.sms.panel.test_phone")}
            value={phone}
            onChange={setPhone}
            inputMode="tel"
            dir="ltr"
            testId="sms-test-phone"
          />
          <Button
            variant="outline"
            disabled={test.isPending || !phone.trim()}
            onClick={() => test.mutate({ phone }, { onError: fail })}
            data-testid="sms-test"
          >
            {t("core.sms.panel.test")}
          </Button>
          {test.data ? (
            <p className="w-full text-small" role="status">
              {test.data.status === "sent"
                ? t("core.sms.panel.test_ok")
                : t(`core.sms.problem.${test.data.error as "rejected"}`)}
              {test.data.status === "failed" && test.data.answer ? (
                <bdi dir="ltr" className="block break-all text-muted-foreground">
                  {test.data.answer}
                </bdi>
              ) : null}
            </p>
          ) : null}
        </div>
      ) : null}
    </Panel>
  );
}

/** What each panel calls the values, so the pattern written there matches what is sent. */
const SLOTS: Partial<Record<SmsProviderCode, Record<(typeof WORDS)[number], string>>> = {
  kavenegar: { name: "token10", shop: "token20", amount: "token", number: "token2", date: "token3" },
  ippanel: { name: "name", shop: "shop", amount: "amount", number: "number", date: "date" },
  smsir: { name: "NAME", shop: "SHOP", amount: "AMOUNT", number: "NUMBER", date: "DATE" },
};

function PatternValues({ provider }: { provider?: SmsProviderCode }) {
  const t = useT();
  const slots = provider ? SLOTS[provider] : undefined;
  if (!slots) return <p className="text-small text-muted-foreground">{t("core.sms.auto.pattern_order")}</p>;
  return (
    <div className="flex flex-col gap-1 text-small text-muted-foreground" data-testid="sms-pattern-values">
      <span>{t("core.sms.auto.pattern_vars")}</span>
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {WORDS.map((w) => (
          <li key={w}>
            <bdi dir="ltr" className="font-medium text-foreground">
              {slots[w]}
            </bdi>
            {" = "}
            {t(`core.sms.word.${w}`)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function EventRow({ event, provider }: { event: SmsEvent; provider?: SmsProviderCode }) {
  const t = useT();
  const toast = useToast();
  const fail = useFail();
  const save = useCoreMutation("core.sms.event_save");
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState(event.body || event.default_body);
  const [pattern, setPattern] = useState(event.pattern);
  const preview = useCoreQuery("core.sms.preview", { key: event.key, body }, open);
  // the ready text is kept as "empty", so it follows the shop's language
  const written = (text: string) => (text.trim() === event.default_body ? "" : text.trim());
  const store = (on: boolean) =>
    save.mutate(
      { key: event.key, on, body: written(body), pattern: pattern.trim() },
      { onSuccess: () => toast.add({ title: t("core.sms.auto.saved"), type: "success" }), onError: fail },
    );
  return (
    <li
      className="flex flex-col gap-2 border-b border-border py-2 last:border-0"
      data-testid={`sms-event-${event.key}`}
    >
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="font-medium">{t(`core.sms.event.${event.key}`)}</span>
          <span className="text-small text-muted-foreground">{t(`core.sms.when.${event.key}`)}</span>
        </div>
        <Button variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
          {t("core.sms.auto.edit")}
        </Button>
        <Switch
          aria-label={t(`core.sms.event.${event.key}`)}
          checked={event.on}
          disabled={save.isPending}
          onCheckedChange={store}
        />
      </div>
      {open ? (
        <div className="flex flex-col gap-2 pb-2">
          <Textarea aria-label={t("core.sms.text")} rows={3} value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-small text-muted-foreground">{t("core.sms.auto.insert")}</span>
            {WORDS.map((w) => (
              <Button key={w} variant="outline" onClick={() => setBody(`${body} {${t(`core.sms.word.${w}`)}}`)}>
                {t(`core.sms.word.${w}`)}
              </Button>
            ))}
          </div>
          {preview.data ? (
            <div className="rounded-lg bg-muted/50 p-3">
              <span className="text-small text-muted-foreground">{t("core.sms.auto.preview")}</span>
              <p className="whitespace-pre-wrap" data-testid="sms-preview">
                {preview.data.text}
              </p>
            </div>
          ) : null}
          <TextField
            className="md:w-80"
            label={t("core.sms.auto.pattern")}
            hint={t("core.sms.auto.pattern_hint")}
            value={pattern}
            onChange={setPattern}
            dir="ltr"
          />
          <PatternValues provider={provider} />
          <Button className="self-start" disabled={save.isPending} onClick={() => store(event.on)}>
            {t("core.common.save")}
          </Button>
        </div>
      ) : null}
    </li>
  );
}
