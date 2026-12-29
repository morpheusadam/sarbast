/** Settings of the shop's text messages: the SMS panel, the automatic messages and their texts. */
import type { SmsCatalog, SmsConfig, SmsEvent, SmsEventKey, SmsProviderCode, SmsWord } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, QueryState, Switch, Textarea, useToast } from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { Panel, SelectField, TextField } from "../ui";
import { TemplatePanel } from "./messages";

const PROVIDERS: readonly SmsProviderCode[] = ["kavenegar", "ippanel", "smsir", "melipayamak"];
const MONEY_WORDS: readonly SmsWord[] = ["name", "shop", "amount", "number", "date"];
/** The values a message has; the others carry only the customer and the shop (and the code). */
const EVENT_WORDS: Partial<Record<SmsEventKey, readonly SmsWord[]>> = {
  approved: ["name", "shop"],
  rejected: ["name", "shop"],
  birthday: ["name", "shop"],
  otp: ["code", "shop", "name"],
};
const wordsOf = (key: SmsEventKey) => EVENT_WORDS[key] ?? MONEY_WORDS;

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
  const [asked, setAsked] = useState(false);
  const catalog = useCoreQuery("core.sms.catalog", {}, asked);
  const lists = asked ? catalog.data : undefined;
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
      {config.data ? (
        <PanelAccount
          saved={config.data}
          lists={lists}
          fetching={asked && catalog.isFetching}
          problem={asked && catalog.error ? errorText(catalog.error) : null}
          onFetch={() => (asked ? void catalog.refetch() : setAsked(true))}
        />
      ) : null}
      <Panel title={t("core.sms.auto.title")} testId="sms-events">
        <p className="text-small text-muted-foreground">{t("core.sms.auto.hint")}</p>
        <ul>
          {events.data?.map((e) => (
            <EventRow
              key={e.key}
              event={e}
              provider={config.data?.provider}
              ready={config.data?.ready ?? false}
              patterns={lists?.patterns ?? []}
            />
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

/** A list the panel gave, plus the saved value when the list no longer has it. */
function withSaved(options: { value: string; label: string }[], saved: string) {
  return !saved || options.some((o) => o.value === saved) ? options : [{ value: saved, label: saved }, ...options];
}

function PanelAccount({
  saved,
  lists,
  fetching,
  problem,
  onFetch,
}: {
  saved: SmsConfig;
  lists?: SmsCatalog;
  fetching: boolean;
  problem: string | null;
  onFetch: () => void;
}) {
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
  // the lists belong to the saved account, not to a provider picked and not yet saved
  const mine = v.provider === saved.provider ? lists : undefined;
  const number = (x: string) => Number.parseInt(x || "0", 10) || 0;
  const submit = () => {
    const fields = {
      enabled: v.enabled,
      provider: v.provider,
      username: v.username,
      sender: v.sender,
      phonebook: v.phonebook,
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
          onChange={(x) => set({ provider: x as SmsProviderCode, phonebook: "" })}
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
        {mine?.senders.length ? (
          <SelectField
            label={t("core.sms.panel.sender")}
            value={v.sender}
            onChange={(sender) => set({ sender })}
            options={withSaved(
              mine.senders.map((x) => ({ value: x, label: x })),
              v.sender,
            )}
            placeholder="—"
            testId="sms-sender"
          />
        ) : (
          <TextField
            label={t("core.sms.panel.sender")}
            hint={t("core.sms.panel.sender_hint")}
            value={v.sender}
            onChange={(sender) => set({ sender })}
            dir="ltr"
            testId="sms-sender"
          />
        )}
        {mine?.offers.phonebooks ? (
          <SelectField
            label={t("core.sms.panel.phonebook")}
            value={v.phonebook}
            onChange={(phonebook) => set({ phonebook })}
            options={withSaved(
              mine.phonebooks.map((x) => ({ value: x.id, label: x.name })),
              v.phonebook,
            )}
            placeholder={t("core.sms.panel.phonebook_none")}
            testId="sms-phonebook"
          />
        ) : null}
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
      {saved.key_hint && v.provider === saved.provider ? (
        <div className="flex flex-col items-start gap-1">
          <Button variant="outline" disabled={fetching} onClick={onFetch} data-testid="sms-fetch">
            {t("core.sms.panel.fetch")}
          </Button>
          <p className="text-small text-muted-foreground" role="status">
            {problem ??
              (lists?.error
                ? t(`core.sms.problem.${lists.error}`)
                : t(lists ? "core.sms.panel.fetched" : "core.sms.panel.fetch_hint"))}
          </p>
          {lists?.answer ? (
            <bdi dir="ltr" className="break-all text-small text-muted-foreground">
              {lists.answer}
            </bdi>
          ) : null}
        </div>
      ) : null}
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
          <TestResult result={test.data} />
        </div>
      ) : null}
    </Panel>
  );
}

function TestResult({ result }: { result?: { status: "sent" | "failed"; error: string; answer: string } }) {
  const t = useT();
  if (!result) return null;
  return (
    <p className="w-full text-small" role="status" data-testid="sms-test-result">
      {result.status === "sent" ? t("core.sms.panel.test_ok") : t(`core.sms.problem.${result.error as "rejected"}`)}
      {result.status === "failed" && result.answer ? (
        <bdi dir="ltr" className="block break-all text-muted-foreground">
          {result.answer}
        </bdi>
      ) : null}
    </p>
  );
}

/** What each panel calls the values, so the pattern written there matches what is sent. */
const SLOTS: Partial<Record<SmsProviderCode, Record<SmsWord, string>>> = {
  kavenegar: { name: "token10", shop: "token20", amount: "token", number: "token2", date: "token3", code: "token" },
  ippanel: { name: "name", shop: "shop", amount: "amount", number: "number", date: "date", code: "code" },
  smsir: { name: "NAME", shop: "SHOP", amount: "AMOUNT", number: "NUMBER", date: "DATE", code: "CODE" },
};

/**
 * Which value of ours goes into which name of the approved pattern. `slots` is `{their name: our
 * value}`; empty means the standard names of the panel. A panel that fills a pattern by order has
 * no names at all.
 */
function PatternValues({
  provider,
  words,
  vars,
  written,
  slots,
  onChange,
}: {
  provider?: SmsProviderCode;
  words: readonly SmsWord[];
  /** The pattern's own names, when the panel told them. */
  vars: string[];
  /** A pattern is chosen, so its names can be changed. */
  written: boolean;
  slots: Record<string, SmsWord>;
  onChange: (slots: Record<string, SmsWord>) => void;
}) {
  const t = useT();
  const standard = provider ? SLOTS[provider] : undefined;
  if (!standard) return <p className="text-small text-muted-foreground">{t("core.sms.auto.pattern_order")}</p>;
  const put = (theirs: string, word: string) => {
    const next = Object.fromEntries(Object.entries(slots).filter(([k]) => k !== theirs));
    onChange(word ? { ...next, [theirs]: word as SmsWord } : next);
  };
  return (
    <div className="flex flex-col gap-2" data-testid="sms-pattern-values">
      {vars.length ? null : (
        <div className="flex flex-col gap-1 text-small text-muted-foreground">
          <span>{t("core.sms.auto.pattern_vars")}</span>
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {words.map((w) => (
              <li key={w}>
                <bdi dir="ltr" className="font-medium text-foreground">
                  {standard[w]}
                </bdi>
                {" = "}
                {t(`core.sms.word.${w}`)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {written ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="text-small font-medium">{t("core.sms.auto.slot_title")}</legend>
          <p className="text-small text-muted-foreground">
            {t(vars.length ? "core.sms.auto.slot_pick" : "core.sms.auto.slot_hint")}
          </p>
          {vars.length ? (
            <div className="grid gap-2 md:grid-cols-2">
              {vars.map((theirs) => (
                <SelectField
                  key={theirs}
                  label={theirs}
                  value={slots[theirs] ?? ""}
                  onChange={(word) => put(theirs, word)}
                  options={words.map((w) => ({ value: w, label: t(`core.sms.word.${w}`) }))}
                  placeholder={t("core.sms.auto.slot_none")}
                  testId={`sms-slot-${theirs}`}
                />
              ))}
            </div>
          ) : (
            <SlotNames words={words} standard={standard} slots={slots} onChange={onChange} />
          )}
          {vars.some((v) => !slots[v]) ? (
            <p className="text-small text-destructive" role="alert" data-testid="sms-slot-missing">
              {t("core.sms.auto.slot_all")}
            </p>
          ) : null}
        </fieldset>
      ) : null}
    </div>
  );
}

/** The pattern's name typed beside each value, when the panel cannot tell the names. */
function SlotNames({
  words,
  standard,
  slots,
  onChange,
}: {
  words: readonly SmsWord[];
  standard: Record<SmsWord, string>;
  slots: Record<string, SmsWord>;
  onChange: (slots: Record<string, SmsWord>) => void;
}) {
  const t = useT();
  // kept per value, so a half-typed name never takes another value's place
  const [names, setNames] = useState<Partial<Record<SmsWord, string>>>(() =>
    Object.fromEntries(Object.entries(slots).map(([theirs, ours]) => [ours, theirs])),
  );
  const write = (word: SmsWord, name: string) => {
    const next = { ...names, [word]: name };
    setNames(next);
    onChange(Object.fromEntries(words.flatMap((w) => (next[w]?.trim() ? [[next[w].trim(), w]] : []))));
  };
  return (
    <div className="grid gap-2 md:grid-cols-2">
      {words.map((w) => (
        <TextField
          key={w}
          label={t("core.sms.auto.slot_for", { word: t(`core.sms.word.${w}`) })}
          value={names[w] ?? ""}
          onChange={(name) => write(w, name)}
          example={standard[w]}
          history={false}
          dir="ltr"
          testId={`sms-slot-${w}`}
        />
      ))}
    </div>
  );
}

function EventRow({
  event,
  provider,
  ready,
  patterns,
}: {
  event: SmsEvent;
  provider?: SmsProviderCode;
  ready: boolean;
  patterns: SmsCatalog["patterns"];
}) {
  const t = useT();
  const toast = useToast();
  const fail = useFail();
  const save = useCoreMutation("core.sms.event_save");
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState(event.body || event.default_body);
  const [pattern, setPattern] = useState(event.pattern);
  const [slots, setSlots] = useState(event.slots);
  const [phone, setPhone] = useState("");
  const test = useCoreMutation("core.sms.test");
  const words = wordsOf(event.key);
  const chosen = patterns.find((p) => p.code === pattern);
  // a pattern's name that is already one of ours needs no choosing
  const pick = (code: string) => {
    setPattern(code);
    const vars = patterns.find((p) => p.code === code)?.vars ?? [];
    const same = vars.flatMap((v) => words.filter((w) => w === v).map((w) => [v, w] as const));
    setSlots(Object.fromEntries(same));
  };
  // every name of an approved pattern needs a value, or the panel sends blanks or refuses
  const unmapped = chosen?.vars.some((v) => !slots[v]) ?? false;
  const preview = useCoreQuery("core.sms.preview", { key: event.key, body }, open);
  // the ready text is kept as "empty", so it follows the shop's language
  const written = (text: string) => (text.trim() === event.default_body ? "" : text.trim());
  const store = (on: boolean, then?: () => void) => {
    if (on && unmapped) return setOpen(true);
    // switching off never keeps a half-filled pattern
    const draft = unmapped
      ? { body: event.body, pattern: event.pattern, slots: event.slots }
      : { body: written(body), pattern: pattern.trim(), slots };
    save.mutate(
      { key: event.key, on, ...draft },
      {
        onSuccess: () => {
          toast.add({ title: t("core.sms.auto.saved"), type: "success" });
          then?.();
        },
        onError: fail,
      },
    );
  };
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
          onCheckedChange={(on) => store(on)}
        />
      </div>
      {open ? (
        <div className="flex flex-col gap-2 pb-2">
          <Textarea aria-label={t("core.sms.text")} rows={3} value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-small text-muted-foreground">{t("core.sms.auto.insert")}</span>
            {words.map((w) => (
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
          {patterns.length ? (
            <>
              <SelectField
                className="md:w-80"
                label={t("core.sms.auto.pattern")}
                value={pattern}
                onChange={pick}
                options={withSaved(
                  patterns.map((p) => ({ value: p.code, label: p.title ? `${p.title} (${p.code})` : p.code })),
                  pattern,
                )}
                placeholder={t("core.sms.auto.pattern_none")}
                testId="sms-pattern"
              />
              {chosen?.text ? (
                <p className="whitespace-pre-wrap rounded-lg bg-muted/50 p-3 text-small" dir="auto">
                  {chosen.text}
                </p>
              ) : null}
            </>
          ) : (
            <TextField
              className="md:w-80"
              label={t("core.sms.auto.pattern")}
              hint={t("core.sms.auto.pattern_hint")}
              value={pattern}
              onChange={setPattern}
              dir="ltr"
              testId="sms-pattern"
            />
          )}
          <PatternValues
            provider={provider}
            words={words}
            vars={chosen?.vars ?? []}
            written={Boolean(pattern.trim())}
            slots={slots}
            onChange={setSlots}
          />
          <Button className="self-start" disabled={save.isPending || unmapped} onClick={() => store(event.on)}>
            {t("core.common.save")}
          </Button>
          {ready ? (
            <div className="flex flex-wrap items-end gap-2 border-t border-border pt-2">
              <TextField
                className="md:w-64"
                label={t("core.sms.panel.test_phone")}
                value={phone}
                onChange={setPhone}
                inputMode="tel"
                dir="ltr"
                testId="sms-event-phone"
              />
              <Button
                variant="outline"
                disabled={save.isPending || test.isPending || unmapped || !phone.trim()}
                onClick={() => store(event.on, () => test.mutate({ phone, key: event.key }, { onError: fail }))}
                data-testid="sms-event-test"
              >
                {t("core.sms.auto.test")}
              </Button>
              <TestResult result={test.data} />
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
