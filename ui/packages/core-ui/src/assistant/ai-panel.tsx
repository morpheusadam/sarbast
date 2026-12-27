import type { AiChatTurn, AiDraftRow } from "@sarbast/client-core";
import { useFormat, useLocale, useT } from "@sarbast/i18n";
import { Button, Input } from "@sarbast/ui-kit";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";
import { type FormEvent, useState } from "react";
import { iqdOf, useCoreMutation, useCoreQuery, useDynamicT, useErrorText } from "../lib";
import { Panel, Screen } from "../ui";

const KIND_KEYS = {
  receipt: "core.ai.kind.receipt",
  payment: "core.ai.kind.payment",
  expense: "core.ai.kind.expense",
  invoice: "core.ai.kind.invoice",
  gold_voucher: "core.ai.kind.gold_voucher",
  unknown: "core.ai.kind.unknown",
} as const;
type KindKey = keyof typeof KIND_KEYS;
const REF_KEYS = {
  account: "core.ai.ref.account",
  party: "core.ai.ref.party",
  expense: "core.ai.ref.expense",
  income: "core.ai.ref.income",
} as const;
const KIND_ROUTE: Record<string, string> = { invoice: "/sales", gold_voucher: "/money" };

type Line = { role: "user" | "assistant" | "error"; text: string; via?: string };

function kindKey(kind: string): (typeof KIND_KEYS)[KindKey] {
  return KIND_KEYS[(kind in KIND_KEYS ? kind : "unknown") as KindKey];
}

/** One open draft: what it would post, and the human buttons. Nothing posts until Confirm is clicked. */
function DraftCard({ draft, onDone }: { draft: AiDraftRow; onDone: (message: string) => void }) {
  const t = useT();
  const fmt = useFormat();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const [error, setError] = useState<string | null>(null);
  const preview = useCoreQuery("core.ai.draft.preview", { draft_id: draft.draft_id });
  const confirm = useCoreMutation("core.ai.draft.confirm");
  const discard = useCoreMutation("core.ai.draft.discard");
  const blocking = preview.data?.blocking ?? [];
  const busy = confirm.isPending || discard.isPending;
  const run = async (action: "confirm" | "discard") => {
    setError(null);
    try {
      if (action === "confirm") {
        await confirm.mutateAsync({ draft_id: draft.draft_id, expected_version: draft.version, user_said_yes: true });
        onDone(t("core.ai.posted"));
      } else {
        await discard.mutateAsync({ draft_id: draft.draft_id });
        onDone(t("core.ai.discarded"));
      }
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <article
      data-testid="ai-draft"
      data-kind={draft.kind}
      className="flex flex-col gap-2 rounded-lg border bg-background p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span data-testid="ai-draft-kind" className="rounded-full bg-secondary px-2 py-0.5 text-caption font-medium">
          {t(kindKey(draft.kind))}
        </span>
        <span className="text-small">{draft.summary}</span>
      </div>
      <p className="text-caption text-muted-foreground">
        {t("core.ai.source")}: <bdi>{draft.source}</bdi>
      </p>
      <ul className="flex flex-col gap-1 text-small" data-testid="ai-draft-journal">
        {(preview.data?.journal ?? []).map((l, i) => (
          <li key={`${l.side}-${l.ref}-${i}`} className="flex justify-between gap-3">
            <span>
              {t(l.side === "debit" ? "core.ai.journal.debit" : "core.ai.journal.credit")}{" "}
              {l.ref in REF_KEYS ? t(REF_KEYS[l.ref as keyof typeof REF_KEYS]) : l.ref}
            </span>
            <span className="tabular-nums">{fmt.money(iqdOf(l.amount_minor))}</span>
          </li>
        ))}
      </ul>
      {blocking.length ? (
        <p role="alert" className="text-small text-destructive">
          {t("core.ai.blocked")} <bdi>{blocking.join(", ")}</bdi>
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-small text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          data-testid="ai-confirm"
          disabled={busy || blocking.length > 0}
          onClick={() => void run("confirm")}
        >
          {t("core.ai.confirm")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="ai-edit"
          disabled={busy}
          onClick={() => void navigate({ to: KIND_ROUTE[draft.kind] ?? "/money" })}
        >
          {t("core.ai.edit")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          data-testid="ai-discard"
          disabled={busy}
          onClick={() => void run("discard")}
        >
          {t("core.ai.discard")}
        </Button>
      </div>
    </article>
  );
}

/** The assistant: chat on one side, the drafts it prepared on the other. A person confirms every draft. */
export function AssistantScreen() {
  const t = useT();
  const locale = useLocale();
  const dt = useDynamicT();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const chat = useCoreMutation("core.ai.chat");
  const parse = useCoreMutation("core.ai.parse");
  const settings = useCoreQuery("core.ai.settings.get", {});
  const drafts = useCoreQuery("core.ai.draft.list", { state: "open" });
  const [text, setText] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const providers = useCoreQuery("core.ai.providers.get", {});
  const providerNames = new Map((providers.data?.providers ?? []).map((p) => [p.id, p.label]));
  const [chips, setChips] = useState<{ id: string; name: string }[]>([]);
  const [understood, setUnderstood] = useState<{ kind: string; missing: string[] } | null>(null);
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  const noProvider = settings.data?.settings["ai.provider"] === "none";
  const open = drafts.data?.drafts ?? [];

  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["cap"] });
  const send = async (message: string) => {
    const msg = message.trim();
    if (!msg || chat.isPending) return;
    const history: AiChatTurn[] = lines
      .filter((l) => l.role !== "error")
      .map((l) => ({ role: l.role as "user" | "assistant", text: l.text }));
    setLines((p) => [...p, { role: "user", text: msg }]);
    setText("");
    setChips([]);
    setUnderstood(null);
    try {
      const p = await parse.mutateAsync({ text: msg, locale_hint: locale }).catch(() => null);
      if (p?.ok && p.data) {
        setUnderstood({ kind: p.data.kind, missing: p.data.missing });
        const party = p.data.fields.party;
        setChips((party?.candidates ?? []).slice(0, 3).map((c) => ({ id: c.party_id, name: c.name })));
      }
      const r = await chat.mutateAsync({ message: msg, locale, history });
      setLines((prev) => [...prev, { role: "assistant", text: r.reply, via: r.provider }]);
    } catch (e) {
      setLines((prev) => [...prev, { role: "error", text: offline ? t("core.ai.offline") : errorText(e) }]);
    }
    refresh();
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send(text);
  };
  const note = (m: string) => {
    setLines((p) => [...p, { role: "assistant", text: m }]);
    refresh();
  };

  return (
    <Screen
      title={t("core.ai.title")}
      description={t("core.ai.description")}
      leading={<Sparkles className="size-5" aria-hidden />}
      testId="assistant"
      actions={
        <span data-testid="ai-open-count" className="rounded-full bg-secondary px-2 py-0.5 text-caption">
          {t("core.ai.drafts")}: {open.length}
        </span>
      }
    >
      <p className="text-small text-muted-foreground">{t("core.ai.safety")}</p>
      {noProvider ? (
        <Panel title={t("core.ai.no_provider_title")} testId="ai-setup">
          <p className="text-small">{t("core.ai.no_provider_body")}</p>
          <Link
            to="/settings/$section"
            params={{ section: "ai" }}
            className="text-small font-medium underline"
            data-testid="ai-open-settings"
          >
            {t("core.ai.open_settings")}
          </Link>
        </Panel>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={t("core.ai.title")}>
          <div className="flex min-h-40 flex-col gap-2" data-testid="ai-history" aria-live="polite">
            {lines.map((l, i) => (
              <p
                key={`${l.role}-${i}`}
                data-role={l.role}
                role={l.role === "error" ? "alert" : undefined}
                className={
                  l.role === "user"
                    ? "self-end rounded-lg bg-primary px-3 py-1.5 text-small text-primary-foreground"
                    : l.role === "error"
                      ? "rounded-lg border border-destructive px-3 py-1.5 text-small text-destructive"
                      : "self-start rounded-lg bg-secondary px-3 py-1.5 text-small"
                }
              >
                <bdi>{l.text}</bdi>
                {l.via && l.via !== "fake" ? (
                  <span className="block text-caption text-muted-foreground" data-testid="ai-answered-by">
                    {t("core.ai.answered_by", { name: providerNames.get(l.via) ?? l.via })}
                  </span>
                ) : null}
              </p>
            ))}
            {chat.isPending ? <p className="text-small text-muted-foreground">{t("core.ai.thinking")}</p> : null}
          </div>
          {understood ? (
            <p className="text-caption text-muted-foreground" data-testid="ai-understood">
              {t("core.ai.understood", { kind: t(kindKey(understood.kind)) })}
              {understood.missing.length
                ? ` · ${t("core.ai.missing", { fields: understood.missing.map((f) => dt(`core.ai.field.${f}`)).join(", ") })}`
                : ""}
            </p>
          ) : null}
          {chips.length ? (
            <div className="flex flex-wrap items-center gap-2" data-testid="ai-chips">
              <span className="text-caption">{t("core.ai.chips")}</span>
              {chips.map((c) => (
                <Button key={c.id} type="button" size="sm" variant="outline" onClick={() => void send(c.name)}>
                  {c.name}
                </Button>
              ))}
            </div>
          ) : null}
          <form onSubmit={onSubmit} className="flex gap-2">
            <Input
              data-testid="ai-input"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t("core.ai.placeholder")}
              aria-label={t("core.ai.title")}
              disabled={noProvider || offline}
            />
            <Button
              type="submit"
              data-testid="ai-send"
              disabled={noProvider || offline || chat.isPending || !text.trim()}
            >
              {t("core.ai.send")}
            </Button>
          </form>
          {offline ? <p className="text-small text-destructive">{t("core.ai.offline")}</p> : null}
        </Panel>
        <Panel title={t("core.ai.drafts")} testId="ai-drafts">
          {open.length === 0 ? <p className="text-small text-muted-foreground">{t("core.ai.drafts_empty")}</p> : null}
          {open.map((d) => (
            <DraftCard key={`${d.draft_id}-${d.version}`} draft={d} onDone={note} />
          ))}
        </Panel>
      </div>
    </Screen>
  );
}
