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
import { decCmp, decSub } from "@sarbast/client-core";
import { KARATS, toGrams, useGoldFormat } from "./lib";
import { tagsInRange } from "./tag-search";
import { useGoldPrintGate } from "./vat";
import { LookupField, TextField } from "./ui";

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
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [manual, setManual] = useState(false);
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
  if (manual) return <ManualLabelDialog onClose={() => setManual(false)} />;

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
            <LookupField
              example={t("gold.example.size")}
              label={t("gold.labels.size")}
              value={size}
              onChange={(v) => setSize(v as Size)}
              options={Object.keys(SIZES).map((s) => ({ value: s, label: `${s} mm` }))}
            />
          </div>
          <fieldset className="flex flex-wrap items-end gap-3 rounded-md border p-3" data-testid="label-range">
            <legend className="px-1 text-small font-medium">{t("gold.ptags.label.range")}</legend>
            <TextField
              example={t("gold.example.count")}
              label={t("gold.ptags.label.range_from")}
              value={from}
              onChange={setFrom}
              dir="ltr"
              testId="label-range-from"
            />
            <TextField
              example={t("gold.example.count")}
              label={t("gold.ptags.label.range_to")}
              value={to}
              onChange={setTo}
              dir="ltr"
              testId="label-range-to"
            />
            <Button
              variant="secondary"
              disabled={!from.trim() && !to.trim()}
              data-testid="label-range-apply"
              onClick={() =>
                toggle(
                  tagsInRange(tags, from, to).map((x) => x.id),
                  true,
                )
              }
            >
              {t("gold.ptags.label.range_apply")}
            </Button>
          </fieldset>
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
          <Button variant="ghost" onClick={() => setManual(true)} data-testid="label-manual">
            {t("gold.ptags.label.manual")}
          </Button>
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

/** The printed label for a piece typed by hand (Tahesab "چاپ دستی اتيکت"): no work id, so no barcode. */
function ManualLabel({
  group,
  name,
  karat,
  weight,
  size,
}: {
  group: string;
  name: string;
  karat: string;
  weight: string;
  size: Size;
}) {
  const g = useGoldFormat();
  const locale = useLocale();
  const [width, height] = SIZES[size];
  return (
    <div
      dir={dirOf(locale)}
      style={{ width: `${width}mm`, height: `${height}mm`, fontSize: `${height / 8}mm` }}
      className="flex flex-col items-center justify-center gap-[1mm] overflow-hidden bg-white p-[1mm] leading-tight text-black"
    >
      {group ? <span className="max-w-full truncate text-[0.7em]">{group}</span> : null}
      <span className="max-w-full truncate font-bold">{name}</span>
      <span className="whitespace-nowrap">
        {karat ? `${g.karat(Number(karat) as (typeof KARATS)[number])} · ` : ""}
        {g.grams(weight)}
      </span>
    </div>
  );
}

/** Tahesab TETIKET_MANUAL_PRINT: group, name, karat, work weight, stone weight (optionally deducted), count. */
export function ManualLabelDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const fmt = useFormat();
  const printGate = useGoldPrintGate();
  const [group, setGroup] = useState("");
  const [name, setName] = useState("");
  const [karat, setKarat] = useState("21");
  const [weight, setWeight] = useState("");
  const [stone, setStone] = useState("");
  const [deduct, setDeduct] = useState(false);
  const [count, setCount] = useState("1");
  const [size, setSize] = useState<Size>("50x25");
  const work = toGrams(weight);
  const stoneG = toGrams(stone) ?? "0.000";
  const net = work === null ? "0.000" : deduct ? decSub(work, stoneG) : work;
  const copies = Math.min(Math.max(Number.parseInt(count, 10) || 0, 0), 500);
  const valid = name.trim() !== "" && work !== null && decCmp(net, "0") > 0 && copies > 0;
  const [width, height] = SIZES[size];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("gold.ptags.manual.title")}</DialogTitle>
          <DialogDescription>{t("gold.ptags.manual.hint")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3" data-testid="label-manual-dialog">
          <div className="grid grid-cols-2 gap-3">
            <TextField
              example={t("gold.example.code")}
              label={t("gold.ptags.manual.group")}
              value={group}
              onChange={setGroup}
              testId="manual-group"
            />
            <TextField
              label={t("gold.ptags.manual.name")}
              value={name}
              onChange={setName}
              testId="manual-name"
              autoFocus
              example={t("gold.example.name")}
            />
            <LookupField
              example={t("gold.example.ayar")}
              label={t("gold.tags.karat")}
              value={karat}
              onChange={setKarat}
              options={KARATS.map((k) => ({ value: String(k), label: String(k) }))}
              testId="manual-karat"
            />
            <LookupField
              example={t("gold.example.size")}
              label={t("gold.labels.size")}
              value={size}
              onChange={(v) => setSize(v as Size)}
              options={Object.keys(SIZES).map((s) => ({ value: s, label: `${s} mm` }))}
            />
            <TextField
              label={t("gold.ptags.manual.weight")}
              value={weight}
              onChange={setWeight}
              dir="ltr"
              inputMode="decimal"
              testId="manual-weight"
              entry="weight"
              example={t("gold.example.weight")}
            />
            <TextField
              label={t("gold.ptags.manual.stone")}
              value={stone}
              onChange={setStone}
              dir="ltr"
              inputMode="decimal"
              testId="manual-stone"
              entry="weight"
              example={t("gold.example.weight")}
            />
            <TextField
              label={t("gold.ptags.manual.count")}
              value={count}
              onChange={setCount}
              dir="ltr"
              inputMode="decimal"
              testId="manual-count"
              entry="number"
              example={t("gold.example.count")}
            />
          </div>
          <label className="flex items-center gap-2 text-small font-medium">
            <Checkbox checked={deduct} onCheckedChange={(on) => setDeduct(on === true)} data-testid="manual-deduct" />
            {t("gold.ptags.manual.deduct")}
          </label>
          {valid ? (
            <div className="self-center border" data-testid="manual-preview">
              <ManualLabel group={group} name={name} karat={karat} weight={net} size={size} />
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("gold.common.cancel")}
          </Button>
          <Button onClick={() => printGate(() => window.print())} disabled={!valid} data-testid="manual-print">
            <Printer aria-hidden />
            {t("gold.labels.print", { count: fmt.number(String(copies)) })}
          </Button>
        </DialogFooter>
      </DialogContent>
      {valid ? (
        <PrintPortal>
          <style>{`@page { size: ${width}mm ${height}mm; margin: 0; }`}</style>
          {Array.from({ length: copies }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: identical copies of one label
            <div key={i} className="break-after-page last:break-after-auto">
              <ManualLabel group={group} name={name} karat={karat} weight={net} size={size} />
            </div>
          ))}
        </PrintPortal>
      ) : null}
    </Dialog>
  );
}
