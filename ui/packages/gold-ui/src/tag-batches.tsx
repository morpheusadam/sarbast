import { useFormat, useT } from "@sarbast/i18n";
import { Button } from "@sarbast/ui-kit";
import { Layers } from "lucide-react";
import { useState } from "react";
import { useGoldFormat, useGoldQuery } from "./lib";
import { FormDialog } from "./ui";

/** Every intake batch with its totals and tag codes (the batch table of the tag register). */
export function BatchesDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const batches = useGoldQuery("gold.tag.batches", {});
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("gold.tags.batches")}
      description={t("gold.tags.batches_hint")}
      submitLabel={t("gold.tags.done_close")}
      onSubmit={onClose}
      testId="tag-batches"
      wide
    >
      {batches.data?.length ? (
        <ul className="flex max-h-[55vh] flex-col gap-2 overflow-auto" data-testid="tag-batches-list">
          {batches.data.map((b) => (
            <li key={b.id} className="rounded-lg border p-3 text-small">
              <p className="flex flex-wrap gap-2 font-medium">
                <bdi dir="ltr">{b.number}</bdi>
                <span>{fmt.date(b.date)}</span>
                <span>{b.party ?? t("gold.tags.source_opening")}</span>
              </p>
              <p>
                {t("gold.tags.batch_line", {
                  count: fmt.number(String(b.count)),
                  weight: g.grams(b.weight),
                  fine: g.grams(b.fine),
                })}
              </p>
              <p className="text-muted-foreground">
                <bdi dir="ltr" className="font-mono">
                  {b.tags.join(", ")}
                </bdi>
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-small text-muted-foreground">{t("gold.tags.batches_empty")}</p>
      )}
    </FormDialog>
  );
}

/** Toolbar button that opens the batch table. */
export function TagBatches() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} data-testid="tags-batches">
        <Layers aria-hidden />
        {t("gold.tags.batches")}
      </Button>
      {open ? <BatchesDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}
