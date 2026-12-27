import type { EInvoice, EInvoiceSettings, EInvoiceStatus } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, QueryState, StatusChip, useToast } from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useMoney } from "../lib";
import { Panel, Screen, SelectField, TextField } from "../ui";

function useFail() {
  const toast = useToast();
  const errorText = useErrorText();
  return (e: unknown) => toast.add({ title: errorText(e), type: "error" });
}

const tone = (status: EInvoiceStatus) =>
  status === "accepted" ? "posted" : status === "rejected" || status === "queued" ? "warning" : "neutral";

/** Save one submission's payload as a JSON file for the trusted company or the portal. */
function Download({ id }: { id: string }) {
  const t = useT();
  const fail = useFail();
  const payload = useCoreMutation("core.einvoice.payload");
  const save = () =>
    payload.mutate(
      { id },
      {
        onSuccess: (file) => {
          const url = URL.createObjectURL(new Blob([JSON.stringify(file.data, null, 2)], { type: "application/json" }));
          const a = document.createElement("a");
          a.href = url;
          a.download = file.file_name;
          a.click();
          URL.revokeObjectURL(url);
        },
        onError: fail,
      },
    );
  return (
    <Button variant="outline" disabled={payload.isPending} onClick={save}>
      {t("core.einvoice.download")}
    </Button>
  );
}

function Submission({ item }: { item: EInvoice }) {
  const t = useT();
  const fmt = useFormat();
  const fail = useFail();
  const mark = useCoreMutation("core.einvoice.set_status");
  const send = useCoreMutation("core.einvoice.send");
  const inquire = useCoreMutation("core.einvoice.inquire");
  const retry = useCoreMutation("core.einvoice.retry");
  const busy = mark.isPending || send.isPending || inquire.isPending || retry.isPending;
  const set = (status: Exclude<EInvoiceStatus, "queued">) => mark.mutate({ id: item.id, status }, { onError: fail });
  // manual marks stay for answers that came from outside; the gateway actions are the normal path
  const next: readonly Exclude<EInvoiceStatus, "queued">[] =
    item.status === "queued" ? ["sent", "cancelled"] : item.status === "sent" ? ["accepted", "rejected"] : [];
  return (
    <li className="flex flex-col gap-2 border-b border-border py-3 last:border-0" data-testid="einvoice-row">
      <div className="flex flex-wrap items-center gap-2">
        <Link to="/sales/$id" params={{ id: item.invoice_id }} className="font-medium hover:underline">
          <bdi dir="ltr">{item.invoice_number}</bdi>
        </Link>
        <span className="text-small text-muted-foreground">{t(`core.einvoice.kind.${item.kind}`)}</span>
        <span className="text-small text-muted-foreground">{fmt.date(item.created_on)}</span>
        <StatusChip tone={tone(item.status)}>{t(`core.einvoice.status.${item.status}`)}</StatusChip>
      </div>
      <bdi dir="ltr" className="self-start font-mono text-small" data-testid="einvoice-tax-id">
        {item.tax_id}
      </bdi>
      {item.message ? (
        <p className="text-small text-muted-foreground" data-testid="einvoice-message">
          {item.message}
        </p>
      ) : null}
      {item.status === "cancelled" ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <Download id={item.id} />
          {item.status === "queued" ? (
            <Button
              disabled={busy}
              data-testid="einvoice-send"
              onClick={() => send.mutate({ id: item.id }, { onError: fail })}
            >
              {t("core.einvoice.send")}
            </Button>
          ) : null}
          {item.status === "sent" && item.reference ? (
            <Button
              variant="outline"
              disabled={busy}
              data-testid="einvoice-inquire"
              onClick={() => inquire.mutate({ id: item.id }, { onError: fail })}
            >
              {t("core.einvoice.inquire")}
            </Button>
          ) : null}
          {item.status === "rejected" || (item.status === "sent" && !item.reference) ? (
            <Button
              variant="outline"
              disabled={busy}
              data-testid="einvoice-retry"
              onClick={() => retry.mutate({ id: item.id }, { onError: fail })}
            >
              {t("core.einvoice.retry")}
            </Button>
          ) : null}
          {next.map((status, index) => (
            <Button key={status} variant={index ? "ghost" : "outline"} disabled={busy} onClick={() => set(status)}>
              {t(`core.einvoice.mark.${status}`)}
            </Button>
          ))}
        </div>
      )}
    </li>
  );
}

function SettingsPanel({ saved }: { saved: EInvoiceSettings }) {
  const t = useT();
  const toast = useToast();
  const fail = useFail();
  const save = useCoreMutation("core.einvoice.set_settings");
  const [memory, setMemory] = useState(saved.memory_id);
  const [economic, setEconomic] = useState(saved.economic_code);
  const [mode, setMode] = useState(saved.test_mode ? "test" : "live");
  const [keyRef, setKeyRef] = useState(saved.private_key_ref);
  const [certRef, setCertRef] = useState(saved.certificate_ref);
  return (
    <Panel testId="einvoice-settings">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(
            {
              memory_id: memory.trim(),
              economic_code: economic.trim(),
              test_mode: mode === "test",
              private_key_ref: keyRef.trim(),
              certificate_ref: certRef.trim(),
            },
            {
              onSuccess: () => toast.add({ title: t("core.einvoice.settings_saved"), type: "success" }),
              onError: fail,
            },
          );
        }}
      >
        <h2 className="font-medium">{t("core.einvoice.settings_title")}</h2>
        <TextField
          label={t("core.einvoice.memory_id")}
          value={memory}
          onChange={setMemory}
          dir="ltr"
          example={t("core.example.memory_id")}
        />
        <TextField
          label={t("core.einvoice.economic_code")}
          value={economic}
          onChange={setEconomic}
          dir="ltr"
          example={t("core.example.economic_code")}
        />
        <SelectField
          label={t("core.einvoice.mode")}
          value={mode}
          onChange={setMode}
          testId="einvoice-mode"
          options={[
            { value: "test", label: t("core.einvoice.mode_test") },
            { value: "live", label: t("core.einvoice.mode_live") },
          ]}
        />
        <TextField
          label={t("core.einvoice.private_key_ref")}
          value={keyRef}
          onChange={setKeyRef}
          dir="ltr"
          example={t("core.example.key_ref")}
        />
        <TextField
          label={t("core.einvoice.certificate_ref")}
          value={certRef}
          onChange={setCertRef}
          dir="ltr"
          example={t("core.example.key_ref")}
        />
        <p className="text-small text-muted-foreground">{t("core.einvoice.keys_hint")}</p>
        <Button type="submit" variant="outline" className="self-start" disabled={save.isPending}>
          {t("core.common.save")}
        </Button>
      </form>
    </Panel>
  );
}

function Portal({ settings }: { settings: EInvoiceSettings }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const fail = useFail();
  const list = useCoreQuery("core.einvoice.list", {});
  const queue = useCoreMutation("core.einvoice.queue");
  const waiting = list.data?.waiting ?? [];
  const [filter, setFilter] = useState("all");
  const rows = (list.data?.rows ?? []).filter((r) => filter === "all" || r.status === filter);
  return (
    <QueryState
      pending={list.isPending}
      error={list.error ? errorText(list.error) : null}
      onRetry={() => list.refetch()}
      rows={4}
    >
      <Panel testId="einvoice-waiting">
        <h2 className="font-medium">{t("core.einvoice.waiting_title")}</h2>
        {waiting.length ? (
          <ul>
            {waiting.map((w) => (
              <li
                key={w.invoice_id}
                className="flex flex-wrap items-center gap-2 border-b border-border py-3 last:border-0"
                data-testid="einvoice-waiting-row"
              >
                <bdi dir="ltr" className="font-medium">
                  {w.invoice_number}
                </bdi>
                <span className="text-small text-muted-foreground">{fmt.date(w.date)}</span>
                <span>{money.full(w.total)}</span>
                <span className="text-small text-muted-foreground">{t(`core.einvoice.kind.${w.kind}`)}</span>
                <Button
                  variant="outline"
                  className="ms-auto"
                  disabled={queue.isPending}
                  onClick={() => queue.mutate({ invoice_id: w.invoice_id }, { onError: fail })}
                >
                  {t("core.einvoice.queue")}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-3 text-muted-foreground">{t("core.einvoice.waiting_empty")}</p>
        )}
      </Panel>
      <Panel testId="einvoice-sent">
        <h2 className="font-medium">{t("core.einvoice.list_title")}</h2>
        <SelectField
          label={t("core.einvoice.filter")}
          value={filter}
          onChange={setFilter}
          testId="einvoice-filter"
          options={[
            { value: "all", label: t("core.einvoice.filter_all") },
            ...(["queued", "sent", "accepted", "rejected", "cancelled"] as const).map((s) => ({
              value: s,
              label: t(`core.einvoice.status.${s}`),
            })),
          ]}
        />
        {rows.length ? (
          <ul>
            {rows.map((r) => (
              <Submission key={r.id} item={r} />
            ))}
          </ul>
        ) : (
          <p className="py-3 text-muted-foreground">{t("core.einvoice.list_empty")}</p>
        )}
      </Panel>
      <SettingsPanel saved={settings} />
    </QueryState>
  );
}

/** Iran e-invoices (TP-005, TP-133..140): queue sales, download the payload, record the answers. */
export function TaxPortalScreen() {
  const t = useT();
  const errorText = useErrorText();
  const settings = useCoreQuery("core.einvoice.settings", {});
  return (
    <Screen title={t("core.einvoice.title")} description={t("core.einvoice.description")} testId="tax-portal">
      <QueryState
        pending={settings.isPending}
        error={settings.error ? errorText(settings.error) : null}
        onRetry={() => settings.refetch()}
        rows={4}
      >
        {settings.data?.available ? (
          <Portal settings={settings.data} />
        ) : (
          <p className="text-muted-foreground">{t("core.einvoice.unavailable")}</p>
        )}
      </QueryState>
    </Screen>
  );
}
