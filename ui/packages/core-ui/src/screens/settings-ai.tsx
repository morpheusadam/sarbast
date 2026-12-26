import type { AiProvider, AiSettings } from "@sarbast/client-core";
import { useLocale, useT } from "@sarbast/i18n";
import { Button, Switch, useToast } from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { Panel, SelectField, TextField } from "../ui";
import { HostedProviders } from "./settings-ai-hosted";

const PROVIDERS: AiProvider[] = ["none", "fake", "ollama", "openai_compat", "router"];
const KINDS = ["receipt", "payment", "expense"] as const;
const KIND_LABELS = {
  receipt: "core.ai.kind.receipt",
  payment: "core.ai.kind.payment",
  expense: "core.ai.kind.expense",
} as const;

/** Settings > AI assistant: which model answers, what it may do, and where the data goes. */
export function AiSection() {
  const t = useT();
  const query = useCoreQuery("core.ai.settings.get", {});
  if (!query.data)
    return (
      <Panel title={t("core.settings.section.ai")} testId="settings-ai-panel">
        {null}
      </Panel>
    );
  return <AiForm initial={query.data.settings} />;
}

function AiForm({ initial }: { initial: AiSettings }) {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const errorText = useErrorText();
  const save = useCoreMutation("core.ai.settings.save");
  const chat = useCoreMutation("core.ai.chat");
  const [v, setV] = useState<AiSettings>(initial);
  const set = <K extends keyof AiSettings>(k: K, x: AiSettings[K]) => setV((s) => ({ ...s, [k]: x }));
  const hosted = v["ai.provider"] === "openai_compat";
  const local = v["ai.provider"] === "ollama" || hosted;
  const onSave = () => {
    const rest: Partial<AiSettings> = { ...v };
    delete rest["ai.egress_warning"];
    save.mutateAsync({ settings: rest }).then(
      (r) => {
        setV(r.settings);
        toast.add({ title: t("core.settings.saved_toast"), type: "success" });
      },
      (e: unknown) => toast.add({ title: errorText(e), type: "error" }),
    );
  };
  const onTest = () => {
    chat.mutateAsync({ message: "ping", locale, history: [] }).then(
      () => toast.add({ title: t("core.settings.ai.test_ok"), type: "success" }),
      (e: unknown) => toast.add({ title: errorText(e), type: "error" }),
    );
  };
  const kinds = new Set(v["ai.allowed_kinds"]);
  const toggleKind = (k: string, on: boolean) => {
    const next = new Set(kinds);
    if (on) next.add(k);
    else next.delete(k);
    set("ai.allowed_kinds", [...next]);
  };
  return (
    <Panel title={t("core.settings.section.ai")} testId="settings-ai-panel">
      <SelectField
        label={t("core.settings.ai.provider")}
        value={v["ai.provider"]}
        onChange={(x) => set("ai.provider", x as AiProvider)}
        options={PROVIDERS.map((p) => ({ value: p, label: t(`core.settings.ai.provider.${p}` as const) }))}
        testId="ai-provider"
      />
      {local ? (
        <>
          <TextField
            label={t("core.settings.ai.model")}
            value={v["ai.model"]}
            onChange={(x) => set("ai.model", x)}
            dir="ltr"
            example={t("core.example.ai_model")}
            testId="ai-model"
          />
          <TextField
            label={t("core.settings.ai.base_url")}
            value={v["ai.base_url"]}
            onChange={(x) => set("ai.base_url", x)}
            dir="ltr"
            example={t("core.example.base_url")}
            testId="ai-base-url"
          />
        </>
      ) : null}
      {hosted ? (
        <div className="flex flex-col gap-2 rounded-lg border border-destructive p-3" data-testid="ai-egress">
          <p role="alert" className="text-small text-destructive">
            {t("core.settings.ai.egress_warning")}
          </p>
          <label className="flex items-center gap-2 text-small">
            <Switch
              checked={v["ai.egress_ack"]}
              onCheckedChange={(on) => set("ai.egress_ack", on)}
              data-testid="ai-egress-ack"
            />
            {t("core.settings.ai.egress_ack")}
          </label>
        </div>
      ) : null}
      {v["ai.provider"] === "router" ? (
        <HostedProviders hosted={v["ai.hosted"]} onChange={(x) => set("ai.hosted", x)} />
      ) : null}
      <TextField
        label={t("core.settings.ai.token_cap")}
        value={v["ai.daily_token_cap"]}
        onChange={(x) => set("ai.daily_token_cap", x.replace(/\D/g, ""))}
        inputMode="numeric"
        dir="ltr"
        example={t("core.example.amount")}
        testId="ai-token-cap"
      />
      <TextField
        example={t("core.cua.ex.days")}
        label={t("core.settings.ai.retention")}
        value={String(v["ai.retention_days"])}
        onChange={(x) => set("ai.retention_days", Math.min(3650, Math.max(1, Number(x.replace(/\D/g, "")) || 1)))}
        inputMode="numeric"
        dir="ltr"
        testId="ai-retention"
      />
      <div className="flex flex-col gap-2 rounded-lg border p-3">
        <label className="flex items-center gap-2 text-small">
          <Switch
            checked={v["ai.allow_confirm"]}
            onCheckedChange={(on) => set("ai.allow_confirm", on)}
            data-testid="ai-allow-confirm"
          />
          {t("core.settings.ai.allow_confirm")}
        </label>
        <p className="text-caption text-muted-foreground">{t("core.settings.ai.allow_confirm_hint")}</p>
        {v["ai.allow_confirm"] ? (
          <>
            <TextField
              example={t("core.example.amount")}
              label={t("core.settings.ai.max_confirm")}
              value={v["ai.max_confirm_minor"]}
              onChange={(x) => set("ai.max_confirm_minor", x.replace(/\D/g, ""))}
              inputMode="numeric"
              dir="ltr"
              testId="ai-max-confirm"
            />
            <div className="flex flex-wrap gap-3">
              {KINDS.map((k) => (
                <label key={k} className="flex items-center gap-2 text-small">
                  <Switch checked={kinds.has(k)} onCheckedChange={(on) => toggleKind(k, on)} />
                  {t(KIND_LABELS[k])}
                </label>
              ))}
            </div>
          </>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" data-testid="ai-save" disabled={save.isPending} onClick={onSave}>
          {t("core.settings.ai.save")}
        </Button>
        <Button
          type="button"
          variant="outline"
          data-testid="ai-test"
          disabled={chat.isPending || v["ai.provider"] === "none"}
          onClick={onTest}
        >
          {t("core.settings.ai.test")}
        </Button>
      </div>
      <div className="flex flex-col gap-1 border-t pt-3">
        <h3 className="text-small font-semibold">{t("core.settings.ai.mcp_title")}</h3>
        <p className="text-caption text-muted-foreground">{t("core.settings.ai.mcp_hint")}</p>
        <Link to="/developer" className="text-small underline">
          {t("core.settings.ai.mcp_open")}
        </Link>
      </div>
    </Panel>
  );
}
