import type { GoldTag } from "@sarbast/client-gold";
import { dirOf, useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Barcode,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  matchesText,
  PrintPortal,
} from "@sarbast/ui-kit";
import { Printer } from "lucide-react";
import { useState } from "react";
import { useGoldFormat } from "./lib";
import { useGoldPrintGate } from "./vat";
import { SelectField } from "./ui";

/** Common thermal label stock, width x height in millimetres. */
const SIZES = { "50x25": [50, 25], "60x30": [60, 30], "40x20": [40, 20] } as const;
type Size = keyof typeof SIZES;

/** One physical label. The price is left off: it moves with the gold rate. */
function Label({ tag, size }: { tag: GoldTag; size: Size }) {
  const g = useGoldFormat();
  const locale = useLocale();
  const [width, height] = SIZES[size];
  return (
    <div
      dir={dirOf(locale)}
      style={{ width: `${width}mm`, height: `${height}mm`, fontSize: `${height / 10}mm` }}
      className="flex flex-col items-center justify-between overflow-hidden bg-white p-[1mm] leading-tight text-black"
    >
      <span className="max-w-full truncate font-bold">{tag.name}</span>
      <span className="whitespace-nowrap">
        {g.karat(tag.karat)} · {g.grams(tag.weight)}
      </span>
      <Barcode value={tag.tag} className="h-[45%] w-full" />
      <bdi dir="ltr" className="font-mono">
        {tag.tag}
      </bdi>
    </div>
  );
}

/** Pick pieces and print one label each. */
export function LabelDialog({
  tags,
  preselected,
  onClose,
}: {
  tags: readonly GoldTag[];
  preselected: readonly string[];
  onClose: () => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const printGate = useGoldPrintGate();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set(preselected));
  const [filter, setFilter] = useState("");
  const [size, setSize] = useState<Size>("50x25");
  const chosen = tags.filter((x) => picked.has(x.id));
  const shown = tags.filter((x) => !filter || matchesText(`${x.tag} ${x.name} ${x.category}`, filter));
  const allShown = shown.length > 0 && shown.every((x) => picked.has(x.id));
  const toggle = (ids: readonly string[], on: boolean) =>
    setPicked((old) => {
      const next = new Set(old);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const [width, height] = SIZES[size];

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("gold.labels.title")}</DialogTitle>
          <DialogDescription>{t("gold.labels.description")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3" data-testid="label-dialog">
          <div className="flex flex-wrap items-end gap-3">
            <Input
              className="min-w-40 flex-1"
              aria-label={t("gold.labels.filter")}
              placeholder={t("gold.labels.filter")}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            <SelectField
              label={t("gold.labels.size")}
              value={size}
              onChange={(v) => setSize(v as Size)}
              options={Object.keys(SIZES).map((s) => ({ value: s, label: `${s} mm` }))}
            />
          </div>
          <label className="flex items-center gap-2 text-small font-medium">
            <Checkbox
              checked={allShown}
              onCheckedChange={(on) =>
                toggle(
                  shown.map((x) => x.id),
                  on === true,
                )
              }
            />
            {t("gold.labels.select_all")}
          </label>
          <ul className="max-h-56 overflow-auto rounded-md border">
            {shown.map((x) => (
              <li key={x.id}>
                <label className="flex items-center gap-2 px-3 py-1.5 text-small hover:bg-accent">
                  <Checkbox checked={picked.has(x.id)} onCheckedChange={(on) => toggle([x.id], on === true)} />
                  <bdi dir="ltr" className="font-mono">
                    {x.tag}
                  </bdi>
                  <span className="truncate">{x.name}</span>
                </label>
              </li>
            ))}
          </ul>
          {chosen[0] ? (
            <div className="self-center border" data-testid="label-preview">
              <Label tag={chosen[0]} size={size} />
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("gold.common.cancel")}
          </Button>
          <Button
            onClick={() => printGate(() => window.print())}
            disabled={chosen.length === 0}
            data-testid="label-print"
          >
            <Printer aria-hidden />
            {t("gold.labels.print", { count: fmt.number(String(chosen.length)) })}
          </Button>
        </DialogFooter>
      </DialogContent>
      {chosen.length > 0 ? (
        <PrintPortal>
          <style>{`@page { size: ${width}mm ${height}mm; margin: 0; }`}</style>
          {chosen.map((x) => (
            <div key={x.id} className="break-after-page last:break-after-auto">
              <Label tag={x} size={size} />
            </div>
          ))}
        </PrintPortal>
      ) : null}
    </Dialog>
  );
}
