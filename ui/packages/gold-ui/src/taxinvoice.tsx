import type { GoldEInvoice, GoldEInvoiceStatus } from "@sarbast/client-gold";
import type { IsoDate } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, QueryState, StatusChip, useToast } from "@sarbast/ui-kit";
import { useState } from "react";
import { useGoldErrorText, useGoldFormat, useGoldMutation, useGoldQuery } from "./lib";
import { Screen, TextField } from "./ui";

const tone = (s: GoldEInvoiceStatus) =>
  s === "accepted" ? "posted" : s === "rejected" || s === "queued" ? "warning" : "neutral";

function Row({ item }: { item: GoldEInvoice }) {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const payload = useGoldMutation("gold.einvoice.payload");
  const mark = useGoldMutation("gold.einvoice.set_status");
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  const next: readonly Exclude<GoldEInvoiceStatus, "queued">[] =
    item.status === "queued" ? ["sent", "cancelled"] : item.status === "sent" ? ["accepted", "rejected"] : [];
  const download = () =>
    payload.mutate(
      { id: item.id },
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
    <li className="flex flex-col gap-2 border-b border-border py-3 last:border-0" data-testid="gold-einvoice-row">
      <div className="flex flex-wrap items-center gap-2">
        <bdi dir="ltr" className="font-medium">
          {item.doc_number}
        </bdi>
        <span className="text-small text-muted-foreground">{t(`gold.einvoice.source.${item.source_kind}`)}</span>
        <span className="text-small text-muted-foreground">{fmt.date(item.created_on)}</span>
        <StatusChip tone={tone(item.status)}>{t(`gold.einvoice.status.${item.status}`)}</StatusChip>
      </div>
      <bdi dir="ltr" className="self-start font-mono text-small">
        {item.tax_id}
      </bdi>
      {item.status === "cancelled" ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" disabled={payload.isPending} onClick={download}>
            {t("gold.einvoice.download")}
          </Button>
          {next.map((status, index) => (
            <Button
              key={status}
              variant={index ? "ghost" : "outline"}
              disabled={mark.isPending}
              onClick={() => mark.mutate({ id: item.id, status }, { onError: fail })}
            >
              {t(`gold.einvoice.mark.${status}`)}
            </Button>
          ))}
        </div>
      )}
    </li>
  );
}

function Quarter() {
  const t = useT();
  const g = useGoldFormat();
  const errorText = useGoldErrorText();
  const year = new Date().getFullYear();
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(`${year}-03-31`);
  const date = /^\d{4}-\d{2}-\d{2}$/;
  const valid = date.test(from) && date.test(to);
  const report = useGoldQuery("gold.einvoice.quarterly", { from: from as IsoDate, to: to as IsoDate }, valid);
  return (
    <section className="rounded-lg border border-border p-4" data-testid="gold-einvoice-quarter">
      <h2 className="font-medium">{t("gold.einvoice.quarter_title")}</h2>
      <p className="text-small text-muted-foreground">{t("gold.einvoice.quarter_hint")}</p>
      <div className="mt-2 flex flex-wrap gap-3">
        <TextField label={t("gold.einvoice.from")} value={from} onChange={setFrom} dir="ltr" />
        <TextField label={t("gold.einvoice.to")} value={to} onChange={setTo} dir="ltr" />
      </div>
      <QueryState
        pending={valid && report.isPending}
        error={report.error ? errorText(report.error) : null}
        onRetry={() => report.refetch()}
        rows={3}
      >
        <table className="mt-3 w-full text-small">
          <thead>
            <tr className="text-muted-foreground">
              <th className="text-start">{t("gold.einvoice.kind")}</th>
              <th className="text-end">{t("gold.einvoice.count")}</th>
              <th className="text-end">{t("gold.einvoice.weight")}</th>
              <th className="text-end">{t("gold.einvoice.total")}</th>
              <th className="text-end">{t("gold.einvoice.tax")}</th>
              <th className="text-end">{t("gold.einvoice.unsent")}</th>
            </tr>
          </thead>
          <tbody>
            {(report.data?.rows ?? []).map((r) => (
              <tr key={r.source_kind} data-testid="gold-einvoice-quarter-row">
                <td>{t(`gold.einvoice.source.${r.source_kind}`)}</td>
                <td className="text-end">{r.count}</td>
                <td className="text-end">{g.grams(r.weight)}</td>
                <td className="text-end">{g.money(r.total)}</td>
                <td className="text-end">{g.money(r.tax)}</td>
                <td className="text-end">{r.unsent}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </QueryState>
    </section>
  );
}

/** Gold sales for the Iran tax portal (TP-134..136) and the quarterly trade-form figures (TP-144). */
export function TaxInvoiceScreen() {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const list = useGoldQuery("gold.einvoice.list", {});
  const queue = useGoldMutation("gold.einvoice.queue");
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  const waiting = list.data?.waiting ?? [];
  const rows = list.data?.rows ?? [];
  return (
    <Screen title={t("gold.einvoice.title")} description={t("gold.einvoice.description")} testId="gold-tax">
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={4}
      >
        <section className="rounded-lg border border-border p-4" data-testid="gold-einvoice-waiting">
          <h2 className="font-medium">{t("gold.einvoice.waiting_title")}</h2>
          {waiting.length ? (
            <ul>
              {waiting.map((w) => (
                <li
                  key={w.id}
                  className="flex flex-wrap items-center gap-2 border-b border-border py-3 last:border-0"
                  data-testid="gold-einvoice-waiting-row"
                >
                  <bdi dir="ltr" className="font-medium">
                    {w.doc_number}
                  </bdi>
                  <span className="text-small text-muted-foreground">{fmt.date(w.date)}</span>
                  <span>{g.money(w.total)}</span>
                  <span className="text-small text-muted-foreground">{t(`gold.einvoice.source.${w.source_kind}`)}</span>
                  <Button
                    variant="outline"
                    className="ms-auto"
                    disabled={queue.isPending}
                    onClick={() => queue.mutate({ id: w.id }, { onError: fail })}
                  >
                    {t("gold.einvoice.queue")}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-3 text-muted-foreground">{t("gold.einvoice.waiting_empty")}</p>
          )}
        </section>
        <section className="rounded-lg border border-border p-4" data-testid="gold-einvoice-sent">
          <h2 className="font-medium">{t("gold.einvoice.list_title")}</h2>
          {rows.length ? (
            <ul>
              {rows.map((r) => (
                <Row key={r.id} item={r} />
              ))}
            </ul>
          ) : (
            <p className="py-3 text-muted-foreground">{t("gold.einvoice.list_empty")}</p>
          )}
        </section>
      </QueryState>
      <Quarter />
    </Screen>
  );
}
