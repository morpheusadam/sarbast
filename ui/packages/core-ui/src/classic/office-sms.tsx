import type { SmsConfig, SmsEvent, SmsEventKey, SmsWord } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useStamp } from "../lib";
import { Panel, Screen, SelectField, TextField } from "../ui";
import { CheckField, ListTable, Pair } from "./kit";

/** The four messages the old program could send, in its order, with the values each one fills. */
const EVENTS = [
  { key: "otp", words: ["code", "shop", "name"] },
  { key: "due_soon", words: ["name", "number", "date", "amount", "shop"] },
  { key: "approved", words: ["name", "shop"] },
  { key: "rejected", words: ["name", "shop"] },
] as const satisfies readonly { key: SmsEventKey; words: readonly SmsWord[] }[];

const GROUPS = [
  { key: "login", events: EVENTS.slice(0, 1) },
  { key: "notify", events: EVENTS.slice(1) },
] as const;

const NONE = "-";

interface Draft {
  on: boolean;
  pattern: string;
  /** Our value -> the pattern's own variable name. */
  names: Partial<Record<SmsWord, string>>;
}

function draftOf(event: SmsEvent | undefined): Draft {
  const names: Draft["names"] = {};
  for (const [theirs, ours] of Object.entries(event?.slots ?? {})) names[ours] = theirs;
  return { on: event?.on ?? false, pattern: event?.pattern ?? "", names };
}

function slotsOf(draft: Draft): Record<string, SmsWord> {
  return Object.fromEntries(
    (Object.entries(draft.names) as [SmsWord, string][])
      .filter(([, theirs]) => theirs.trim())
      .map(([ours, theirs]) => [theirs.trim(), ours]),
  );
}

const PAGE = 15;

function Log() {
  const t = useT();
  const stamp = useStamp();
  const [page, setPage] = useState(1);
  const log = useCoreQuery("core.sms.log", { limit: PAGE, offset: (page - 1) * PAGE }).data;
  return (
    <Panel title={t("core.classic.office.sms_log")}>
      <ListTable
        testId="sms-log"
        rows={log?.rows ?? []}
        rowKey={(r) => r.id}
        page={page}
        total={log?.total ?? 0}
        onPage={setPage}
        empty={{ title: t("core.classic.office.sms_none") }}
        columns={[
          { key: "at", label: t("core.classic.office.sms_time"), cell: (r) => stamp(r.created_at) },
          { key: "phone", label: t("core.classic.office.sms_to"), cell: (r) => <bdi dir="ltr">{r.phone}</bdi> },
          {
            key: "event",
            label: t("core.classic.office.sms_event"),
            cell: (r) => (r.event && r.event !== "club" ? t(`core.sms.event.${r.event}`) : "—"),
          },
          {
            key: "status",
            label: t("core.classic.status"),
            cell: (r) =>
              t(
                r.status === "sent"
                  ? "core.classic.office.sms_sent"
                  : r.status === "failed" || r.status === "cancelled"
                    ? "core.classic.office.sms_failed"
                    : "core.classic.office.sms_waiting",
              ),
          },
        ]}
      />
    </Panel>
  );
}

function SmsForm({ config, events }: { config: SmsConfig; events: SmsEvent[] }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const saveConfig = useCoreMutation("core.sms.config_save");
  const saveEvent = useCoreMutation("core.sms.event_save");
  const test = useCoreMutation("core.sms.test");
  const [asked, setAsked] = useState(false);
  const catalog = useCoreQuery("core.sms.catalog", {}, asked).data;
  const [key, setKey] = useState("");
  const [sender, setSender] = useState(config.sender);
  const [phonebook, setPhonebook] = useState(config.phonebook);
  const [drafts, setDrafts] = useState(() =>
    Object.fromEntries(EVENTS.map((e) => [e.key, draftOf(events.find((x) => x.key === e.key))])),
  );
  const [phone, setPhone] = useState("");
  const [testKey, setTestKey] = useState<SmsEventKey>("otp");
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  const patch = (event: SmsEventKey, next: Partial<Draft>) =>
    setDrafts((all) => ({ ...all, [event]: { ...(all[event] as Draft), ...next } }));

  const submit = async () => {
    const provider = config.key_hint ? config.provider : "ippanel";
    try {
      await saveConfig.mutateAsync({
        enabled: Boolean(config.key_hint || key.trim()),
        provider,
        username: config.username,
        sender: sender.trim(),
        phonebook,
        from_hour: config.from_hour,
        to_hour: config.to_hour,
        days_before: config.days_before,
        ...(key.trim() ? { key: key.trim() } : {}),
      });
      for (const { key: id } of EVENTS) {
        const old = events.find((x) => x.key === id);
        const draft = drafts[id] as Draft;
        if (!old || JSON.stringify(draftOf(old)) === JSON.stringify(draft)) continue;
        await saveEvent.mutateAsync({
          key: id,
          on: draft.on,
          body: old.body,
          pattern: draft.pattern.trim(),
          slots: slotsOf(draft),
        });
      }
      setKey("");
      toast.add({ title: t("core.classic.office.sms_saved"), type: "success" });
    } catch (e) {
      fail(e);
    }
  };

  const books = catalog?.phonebooks ?? [];
  const bookOptions = [
    { value: NONE, label: t("core.classic.office.sms_no_book") },
    ...books.map((b) => ({ value: b.id, label: b.name })),
    ...(phonebook && !books.some((b) => b.id === phonebook) ? [{ value: phonebook, label: phonebook }] : []),
  ];

  return (
    <Screen
      title={t("core.classic.office.sms")}
      description={t("core.classic.office.sms_hint")}
      wide={false}
      testId="classic-sms"
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Panel
          title={t("core.classic.office.sms_link")}
          actions={
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!config.key_hint}
              onClick={() => setAsked(true)}
            >
              {t("core.classic.office.sms_load")}
            </Button>
          }
        >
          <p className="text-small text-muted-foreground">{t("core.classic.office.sms_link_hint")}</p>
          {catalog?.error ? (
            <p role="alert" className="text-small text-destructive">
              {catalog.answer || t("core.classic.office.sms_load_failed")}
            </p>
          ) : null}
          <TextField
            label={t("core.classic.office.sms_key")}
            value={key}
            onChange={setKey}
            dir="ltr"
            type="password"
            hint={
              config.key_hint
                ? t("core.classic.office.sms_key_saved", { key: config.key_hint })
                : t("core.classic.office.sms_key_hint")
            }
          />
          <TextField
            label={t("core.classic.office.sms_sender")}
            value={sender}
            onChange={setSender}
            dir="ltr"
            hint={t("core.classic.office.sms_sender_hint")}
          />
          <SelectField
            label={t("core.classic.office.sms_book")}
            value={phonebook || NONE}
            onChange={(v) => setPhonebook(v === NONE ? "" : v)}
            options={bookOptions}
          />
          <p className="text-caption text-muted-foreground">{t("core.classic.office.sms_book_hint")}</p>
          <p className="text-caption text-muted-foreground">{t("core.classic.office.sms_load_hint")}</p>
        </Panel>

        {GROUPS.map((group) => (
          <Panel key={group.key} title={t(`core.classic.office.sms_group.${group.key}`)}>
            <p className="text-small text-muted-foreground">{t("core.classic.office.sms_group_hint")}</p>
            {group.events.map((event) => {
              const draft = drafts[event.key] as Draft;
              const label = t(`core.classic.office.sms_name.${event.key}`);
              return (
                <fieldset key={event.key} className="flex flex-col gap-3 rounded-lg border p-3">
                  <legend className="sr-only">{label}</legend>
                  <CheckField label={label} checked={draft.on} onChange={(on) => patch(event.key, { on })} />
                  <p className="text-small text-muted-foreground">{t(`core.classic.office.sms_about.${event.key}`)}</p>
                  <TextField
                    label={t("core.classic.office.sms_pattern")}
                    value={draft.pattern}
                    onChange={(pattern) => patch(event.key, { pattern })}
                    dir="ltr"
                    testId={`sms-pattern-${event.key}`}
                  />
                  <p className="text-small font-medium">{t("core.classic.office.sms_match")}</p>
                  <Pair>
                    {event.words.map((word) => (
                      <TextField
                        key={word}
                        label={t(`core.classic.office.sms_word.${word}`)}
                        value={draft.names[word] ?? ""}
                        onChange={(v) => patch(event.key, { names: { ...draft.names, [word]: v } })}
                        dir="ltr"
                      />
                    ))}
                  </Pair>
                </fieldset>
              );
            })}
            <p className="text-caption text-muted-foreground">{t("core.classic.office.sms_match_hint")}</p>
          </Panel>
        ))}

        <p className="rounded-lg border bg-warning/10 p-3 text-small">{t("core.classic.office.sms_warning")}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={saveConfig.isPending} data-testid="form-save">
            {t("core.classic.office.save_settings")}
          </Button>
          <Button type="button" variant="outline" onClick={() => void navigate({ to: "/" })}>
            {t("core.common.cancel")}
          </Button>
        </div>
      </form>

      <Panel title={t("core.classic.office.sms_test")}>
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            test.mutate(
              { phone: phone.trim(), key: testKey },
              {
                onSuccess: (r) =>
                  r.status === "failed"
                    ? toast.add({ title: r.answer || t("core.classic.office.sms_failed"), type: "error" })
                    : toast.add({ title: t("core.classic.office.sms_test_sent"), type: "success" }),
                onError: fail,
              },
            );
          }}
        >
          <Pair>
            <TextField label={t("core.classic.office.sms_mobile")} value={phone} onChange={setPhone} dir="ltr" />
            <SelectField
              label={t("core.classic.office.sms_pattern_one")}
              value={testKey}
              onChange={(v) => setTestKey(v as SmsEventKey)}
              options={EVENTS.map((e) => ({ value: e.key, label: t(`core.classic.office.sms_name.${e.key}`) }))}
            />
          </Pair>
          <Button type="submit" variant="outline" className="self-start" disabled={test.isPending}>
            {t("core.classic.office.sms_test")}
          </Button>
        </form>
      </Panel>
      <Log />
    </Screen>
  );
}

export function ClassicSms() {
  const config = useCoreQuery("core.sms.config", {}).data;
  const events = useCoreQuery("core.sms.events", {}).data;
  return config && events ? <SmsForm config={config} events={events} /> : null;
}
