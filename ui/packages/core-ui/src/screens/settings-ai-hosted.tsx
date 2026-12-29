import type { AiHosted, AiHostedSlot, AiProviderRow, AiProviderTest } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Badge, Button, Switch, useToast } from "@sarbast/ui-kit";
import { useState } from "react";
import { useAskDelete } from "./ask-delete";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { TextField } from "../ui";

const EMPTY_SLOT: AiHostedSlot = { enabled: false, egress_ack: false, model: "" };

/** Chain order: saved order first, then any provider the saved list does not name yet. */
function orderedRows(rows: AiProviderRow[], chain: string[]): AiProviderRow[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: AiProviderRow[] = [];
  for (const id of chain) {
    const r = byId.get(id);
    if (r) {
      out.push(r);
      byId.delete(id);
    }
  }
  return [...out, ...byId.values()];
}

/**
 * Settings > AI assistant > provider chain. Consent, order and model are part of the settings form
 * (saved with the Save button); keys and the connection test act at once and never show the key.
 */
export function HostedProviders({ hosted, onChange }: { hosted: AiHosted; onChange: (next: AiHosted) => void }) {
  const t = useT();
  const view = useCoreQuery("core.ai.providers.get", {});
  const [dragId, setDragId] = useState<string | null>(null);
  if (!view.data) return <div data-testid="ai-hosted" />;
  const rows = orderedRows(view.data.providers, hosted.chain);
  const order = rows.map((r) => r.id);
  const slotOf = (id: string): AiHostedSlot => hosted.providers[id] ?? EMPTY_SLOT;
  const setSlot = (id: string, patch: Partial<AiHostedSlot>) =>
    onChange({ ...hosted, chain: order, providers: { ...hosted.providers, [id]: { ...slotOf(id), ...patch } } });
  const move = (from: number, to: number) => {
    if (to < 0 || to >= order.length || from === to) return;
    const next = [...order];
    const [id] = next.splice(from, 1);
    if (id) next.splice(to, 0, id);
    onChange({ ...hosted, chain: next });
  };
  return (
    <div className="flex flex-col gap-3" data-testid="ai-hosted">
      <h3 className="text-small font-semibold">{t("core.settings.ai.hosted.title")}</h3>
      <p className="text-caption text-muted-foreground">{t("core.settings.ai.hosted.hint")}</p>
      <p
        role="note"
        className="rounded-lg border border-destructive p-3 text-small text-destructive"
        data-testid="ai-hosted-warning"
      >
        {t("core.settings.ai.hosted.warning")}
      </p>
      <label className="flex items-center gap-2 text-small">
        <Switch
          checked={hosted.redact_names}
          onCheckedChange={(on) => onChange({ ...hosted, chain: order, redact_names: on })}
          data-testid="ai-redact-names"
        />
        {t("core.settings.ai.hosted.redact")}
      </label>
      <p className="text-caption text-muted-foreground">{t("core.settings.ai.hosted.redact_hint")}</p>
      <ol className="flex flex-col gap-3" data-testid="ai-chain">
        {rows.map((row, i) => (
          <li
            key={row.id}
            data-testid={`ai-prov-${row.id}`}
            draggable
            onDragStart={() => setDragId(row.id)}
            onDragEnd={() => setDragId(null)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (dragId) move(order.indexOf(dragId), i);
              setDragId(null);
            }}
            className="rounded-lg border p-3"
          >
            <ProviderRow
              row={row}
              slot={slotOf(row.id)}
              index={i}
              last={rows.length - 1}
              onSlot={(patch) => setSlot(row.id, patch)}
              onMove={(to) => move(i, to)}
            />
          </li>
        ))}
      </ol>
    </div>
  );
}

function ProviderRow({
  row,
  slot,
  index,
  last,
  onSlot,
  onMove,
}: {
  row: AiProviderRow;
  slot: AiHostedSlot;
  index: number;
  last: number;
  onSlot: (patch: Partial<AiHostedSlot>) => void;
  onMove: (to: number) => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const setKey = useCoreMutation("core.ai.key.set");
  const delKey = useCoreMutation("core.ai.key.delete");
  const [ask, askDialog] = useAskDelete();
  const test = useCoreMutation("core.ai.provider.test");
  const [key, setKeyText] = useState("");
  const [result, setResult] = useState<AiProviderTest | string | null>(null);
  const needsKey = !row.local;
  const canEnable = slot.egress_ack && (!needsKey || row.has_key || row.key_source !== null);
  const onSaveKey = () =>
    setKey.mutateAsync({ provider: row.id, key: key.trim() }).then(
      () => {
        setKeyText("");
        toast.add({ title: t("core.settings.ai.hosted.key_saved"), type: "success" });
      },
      (e: unknown) => toast.add({ title: errorText(e), type: "error" }),
    );
  const removeKey = () =>
    delKey.mutateAsync({ provider: row.id }).then(
      () => toast.add({ title: t("core.settings.ai.hosted.key_removed"), type: "success" }),
      (e: unknown) => toast.add({ title: errorText(e), type: "error" }),
    );
  const onRemoveKey = () => ask(`API key: ${row.id}`, () => void removeKey());
  const onTest = () => {
    setResult(null);
    test.mutateAsync({ provider: row.id }).then(
      (r) => setResult(r),
      (e: unknown) => setResult(errorText(e)),
    );
  };
  const keyStatus =
    row.key_source === "env"
      ? "core.settings.ai.hosted.key_env"
      : row.has_key
        ? "core.settings.ai.hosted.key_stored"
        : "core.settings.ai.hosted.key_missing";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold" data-testid={`ai-prov-name-${row.id}`}>
          {index + 1}. {row.label}
        </span>
        <Badge variant={row.local || row.free ? "secondary" : "outline"}>
          {row.local
            ? t("core.settings.ai.hosted.local")
            : row.free
              ? t("core.settings.ai.hosted.free")
              : t("core.settings.ai.hosted.paid")}
        </Badge>
        {row.cooldown_secs > 0 ? (
          <span className="text-caption text-muted-foreground" data-testid={`ai-prov-cooling-${row.id}`}>
            {t("core.settings.ai.hosted.cooling", { n: String(row.cooldown_secs) })}
          </span>
        ) : null}
        <span className="ms-auto flex gap-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={t("core.settings.ai.hosted.up")}
            disabled={index === 0}
            onClick={() => onMove(index - 1)}
            data-testid={`ai-prov-up-${row.id}`}
          >
            {"↑"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={t("core.settings.ai.hosted.down")}
            disabled={index === last}
            onClick={() => onMove(index + 1)}
            data-testid={`ai-prov-down-${row.id}`}
          >
            {"↓"}
          </Button>
        </span>
      </div>
      {!row.local ? (
        <label className="flex items-center gap-2 text-small">
          <Switch
            checked={slot.egress_ack}
            onCheckedChange={(on) => onSlot(on ? { egress_ack: true } : { egress_ack: false, enabled: false })}
            data-testid={`ai-prov-ack-${row.id}`}
          />
          {t("core.settings.ai.hosted.ack")}
        </label>
      ) : null}
      <label className="flex items-center gap-2 text-small">
        <Switch
          checked={slot.enabled}
          disabled={!row.local && !canEnable}
          onCheckedChange={(on) => onSlot({ enabled: on })}
          data-testid={`ai-prov-enable-${row.id}`}
        />
        {t("core.settings.ai.hosted.enable")}
      </label>
      {!row.free && !row.local ? (
        <p className="text-caption text-muted-foreground">{t("core.settings.ai.hosted.paid_note")}</p>
      ) : null}
      {needsKey ? (
        <div className="flex flex-col gap-1">
          <TextField
            label={t("core.settings.ai.hosted.key")}
            value={key}
            onChange={setKeyText}
            type="password"
            dir="ltr"
            history={false}
            testId={`ai-prov-key-${row.id}`}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={setKey.isPending || key.trim().length === 0}
              onClick={onSaveKey}
              data-testid={`ai-prov-key-save-${row.id}`}
            >
              {t("core.settings.ai.hosted.key_save")}
            </Button>
            {row.has_key && row.key_source === "keychain" ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={delKey.isPending}
                onClick={onRemoveKey}
                data-testid={`ai-prov-key-remove-${row.id}`}
              >
                {t("core.settings.ai.hosted.key_remove")}
              </Button>
            ) : null}
            <span className="text-caption" data-testid={`ai-prov-key-status-${row.id}`}>
              {t(keyStatus)}
            </span>
            {row.key_url ? (
              <a href={row.key_url} target="_blank" rel="noreferrer noopener" className="text-caption underline">
                {t("core.settings.ai.hosted.get_key")}
              </a>
            ) : null}
          </div>
        </div>
      ) : null}
      <TextField
        example={t("core.example.ai_model")}
        label={t("core.settings.ai.hosted.model")}
        value={slot.model}
        onChange={(x) => onSlot({ model: x.trim() })}
        suggestions={row.models}
        history={false}
        dir="ltr"
        hint={t("core.settings.ai.hosted.model_hint", { model: row.default_model })}
        testId={`ai-prov-model-${row.id}`}
      />
      {!row.models_verified ? (
        <p className="text-caption text-muted-foreground">{t("core.settings.ai.hosted.unverified")}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={test.isPending || (needsKey && !row.has_key)}
          onClick={onTest}
          data-testid={`ai-prov-test-${row.id}`}
        >
          {t("core.settings.ai.hosted.test")}
        </Button>
        <span className="text-caption text-muted-foreground">{t("core.settings.ai.hosted.test_hint")}</span>
      </div>
      {result !== null ? (
        <p role="status" className="text-small" data-testid={`ai-prov-result-${row.id}`}>
          {typeof result === "string"
            ? t("core.settings.ai.hosted.test_fail", { error: result })
            : result.ok
              ? t("core.settings.ai.hosted.test_ok", { model: result.model, ms: String(result.ms) })
              : t("core.settings.ai.hosted.test_fail", { error: result.error ?? "" })}
        </p>
      ) : null}
      {askDialog}
    </div>
  );
}
