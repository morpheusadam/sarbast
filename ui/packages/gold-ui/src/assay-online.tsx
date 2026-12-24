import type { Assay } from "@sarbast/client-gold";
import { useT } from "@sarbast/i18n";
import { Button, StatusChip, useToast } from "@sarbast/ui-kit";
import { Copy, FlaskConical } from "lucide-react";
import { useState } from "react";
import { useGoldFormat } from "./lib";
import { ReadOut } from "./ops-ui";
import { LookupField, Panel } from "./ui";

/**
 * Online assay view: pick any received assay and read its answer on one card (claimed against assayed purity,
 * fine weight and the change); a waiting one opens the result form, a graded one can be copied as text.
 */
export function OnlineAssay({
  rows,
  onGrade,
}: {
  rows: readonly Assay[];
  onGrade: (row: Assay) => void;
}) {
  const t = useT();
  const g = useGoldFormat();
  const toast = useToast();
  const [picked, setPicked] = useState("");
  const live = rows.filter((r) => r.state !== "void");
  const row = live.find((r) => r.id === picked);
  const text = row
    ? [
        row.number,
        row.party ?? "",
        row.lab ?? "",
        `${t("gold.assay.claimed")}: ${row.claimed}`,
        row.purity ? `${t("gold.assay.purity")}: ${row.purity}` : "",
        row.fine ? `${t("gold.assay.online.fine")}: ${g.grams(row.fine)}` : "",
      ]
        .filter(Boolean)
        .join(" | ")
    : "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.add({ title: t("gold.assay.online.copied"), type: "success" });
    } catch {
      toast.add({ title: t("gold.assay.online.copy_failed"), type: "error" });
    }
  };
  return (
    <Panel title={t("gold.assay.online.title")} testId="assay-online">
      <p className="text-small text-muted-foreground">
        {t("gold.assay.online.hint")}
      </p>
      <LookupField
        label={t("gold.assay.online.pick")}
        value={picked}
        onChange={setPicked}
        options={live.map((r) => ({
          value: r.id,
          label: [r.number, r.party, r.lab].filter(Boolean).join(" · "),
        }))}
        testId="assay-online-pick"
      />
      {row ? (
        <div
          className="grid gap-3 md:grid-cols-3"
          data-testid="assay-online-card"
        >
          <ReadOut
            label={t("gold.assay.state")}
            value={t(`gold.assay.state.${row.state}`)}
          />
          <ReadOut
            label={t("gold.assay.online.weight")}
            value={g.grams(row.weight)}
          />
          <ReadOut label={t("gold.assay.claimed")} value={row.claimed} />
          <ReadOut
            label={t("gold.assay.purity")}
            value={row.purity ?? "—"}
            testId="assay-online-purity"
          />
          <ReadOut
            label={t("gold.assay.online.fine")}
            value={row.fine ? g.grams(row.fine) : "—"}
          />
          <ReadOut
            label={t("gold.assay.online.change")}
            value={row.change ? g.grams(row.change) : "—"}
          />
          <div className="flex flex-wrap items-center gap-2 md:col-span-3">
            <StatusChip tone={row.state === "assayed" ? "posted" : "warning"}>
              {t(`gold.assay.state.${row.state}`)}
            </StatusChip>
            {row.state === "posted" ? (
              <Button
                type="button"
                size="sm"
                onClick={() => onGrade(row)}
                data-testid="assay-online-enter"
              >
                <FlaskConical aria-hidden />
                {t("gold.assay.result")}
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void copy()}
                data-testid="assay-online-copy"
              >
                <Copy aria-hidden />
                {t("gold.assay.online.copy")}
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </Panel>
  );
}
