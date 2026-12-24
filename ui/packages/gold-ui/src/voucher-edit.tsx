import type { VoucherLine } from "@sarbast/client-gold";
import type { MessageKey } from "@sarbast/i18n";
import { useState } from "react";
import { useGoldT } from "./lib";
import { FormDialog, TextField } from "./ui";
import { ExtraField } from "./voucher-fields";
import { allFields, cleanExtra, EXTRAS, findSub } from "./voucher-tabs";

/** Tahesab "جزییات سند" (TEDIT_RIZAGHLAM) for a line still on the document: its recorded inputs and its description. */
export function LineDetailDialog({
  line,
  onApply,
  onClose,
}: {
  line: VoucherLine;
  onApply: (patch: { note: string; extra: Record<string, string> | undefined }) => void;
  onClose: () => void;
}) {
  const t = useGoldT();
  const found = line.op ? findSub(line.op) : null;
  const companion = found?.sub.companion?.field;
  const ids = found ? allFields(found.sub).filter((id) => id in EXTRAS && id !== companion) : [];
  const [extras, setExtras] = useState<Record<string, string>>(line.extra ?? {});
  const [note, setNote] = useState(line.note ?? "");
  return (
    <FormDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t("gold.voucher.detail.title")}
      description={line.op && found ? t(`gold.voucher.op.${line.op}` as MessageKey) : t("gold.voucher.detail.plain")}
      submitLabel={t("gold.voucher.detail.apply")}
      onSubmit={() => onApply({ note: note.trim(), extra: cleanExtra(extras, ids) })}
      wide
      testId="voucher-detail-dialog"
    >
      <div className="grid gap-4 md:grid-cols-2">
        {ids.map((id) => (
          <ExtraField
            key={id}
            id={id}
            value={extras[id] ?? ""}
            onChange={(v) => setExtras((s) => ({ ...s, [id]: v }))}
          />
        ))}
        <TextField
          label={t("gold.voucher.note")}
          value={note}
          onChange={setNote}
          testId="voucher-detail-note"
          autoFocus
          example={t("gold.example.note")}
        />
      </div>
    </FormDialog>
  );
}
