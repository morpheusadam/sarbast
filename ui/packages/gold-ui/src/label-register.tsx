import { useT } from "@sarbast/i18n";
import { Button, QueryState } from "@sarbast/ui-kit";
import { Printer, StickyNote } from "lucide-react";
import { useState } from "react";
import { LabelDialog } from "./labels";
import { useGoldErrorText, useGoldQuery } from "./lib";
import { IntakeDialog } from "./tag-forms";
import { Panel, Screen } from "./ui";

/**
 * Tags without a descriptive card (TP-105): pieces that only need a printed label and a code.
 * Nothing goes into stock or the books; the register lists them and prints their labels.
 */
export function LabelRegisterScreen() {
  const t = useT();
  const errorText = useGoldErrorText();
  const tags = useGoldQuery("gold.tag.list", {});
  const rows = (tags.data ?? []).filter((x) => x.status === "label_only");
  const [adding, setAdding] = useState(false);
  const [printing, setPrinting] = useState(false);
  return (
    <Screen
      title={t("gold.tags.without_card")}
      description={t("gold.tags.label_only_hint")}
      testId="gold-label-register"
      actions={
        <>
          <Button
            variant="outline"
            size="sm"
            disabled={rows.length === 0}
            onClick={() => setPrinting(true)}
            data-testid="label-register-print"
          >
            <Printer aria-hidden />
            {t("gold.labels.title")}
          </Button>
          <Button onClick={() => setAdding(true)} disabled={!tags.data} data-testid="label-register-add">
            <StickyNote aria-hidden />
            {t("gold.tags.label_only")}
          </Button>
        </>
      }
    >
      <QueryState
        pending={tags.isPending}
        error={tags.error ? errorText(tags.error) : null}
        onRetry={() => tags.refetch()}
      >
        <Panel>
          <table className="w-full text-sm" data-testid="label-register-table">
            <thead>
              <tr className="text-start">
                <th>{t("gold.tags.tag")}</th>
                <th>{t("gold.tags.name")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.id} data-testid="label-register-row">
                  <td dir="ltr">{x.tag}</td>
                  <td>{x.name}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">{t("gold.tags.empty")}</p> : null}
        </Panel>
      </QueryState>
      {adding ? <IntakeDialog labelOnly onClose={() => setAdding(false)} /> : null}
      {printing ? (
        <LabelDialog tags={rows} preselected={rows.map((x) => x.id)} onClose={() => setPrinting(false)} />
      ) : null}
    </Screen>
  );
}
