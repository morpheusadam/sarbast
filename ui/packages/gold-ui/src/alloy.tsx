import { type DecStr, decCmp, decStr } from "@sarbast/client-core";
import type { IsoDate } from "@sarbast/client-core/contract";
import type { AlloyDoc, AlloyLine } from "@sarbast/client-gold";
import { useT } from "@sarbast/i18n";
import { Button, Checkbox, type DataColumn, DataTable, useToast } from "@sarbast/ui-kit";
import { ChevronLeft, ChevronRight, FilePlus, Printer, RotateCcw, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { alloyCalc } from "./alloy-math";
import { toGrams, useGoldErrorText, useGoldFormat, useGoldMutation, useGoldQuery, workingDay } from "./lib";
import { FKeys, ReadOut, Section } from "./ops-ui";
import { FormDialog, TextField } from "./ui";

/** A purity typed per mille: above zero and at most 1000. */
function purityOf(text: string): DecStr | null {
  const parsed = toGrams(text);
  if (parsed === null || decCmp(parsed, "0") <= 0 || decCmp(parsed, "1000") > 0) return null;
  return decStr(parsed);
}

/**
 * Alloy calculator (TAYAR_KARDAN): the golds to melt together, the base purity and the ingot in stock;
 * it shows how much ingot, copper and silver bring the melt to the base. A sheet can be saved and reopened.
 */
export function AlloyDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const docs = useGoldQuery("gold.alloy.list", {});
  const save = useGoldMutation("gold.alloy.save");
  const [lines, setLines] = useState<AlloyLine[]>([]);
  const [weight, setWeight] = useState("");
  const [purity, setPurity] = useState("750");
  const [base, setBase] = useState("750");
  const [ingot, setIngot] = useState("995");
  const [silver, setSilver] = useState("0");
  const [date, setDate] = useState(workingDay);
  const [number, setNumber] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [at, setAt] = useState(-1);
  const [tried, setTried] = useState(false);

  const baseV = purityOf(base);
  const ingotV = purityOf(ingot);
  const silverV = toGrams(silver);
  const silverOk = silverV !== null && decCmp(silverV, "0") >= 0 && decCmp(silverV, "100") <= 0;
  const calc = useMemo(
    () =>
      baseV && ingotV && silverOk && silverV
        ? alloyCalc({ lines, base: baseV, ingot: ingotV, silverShare: silverV })
        : null,
    [lines, baseV, ingotV, silverOk, silverV],
  );

  // F6 / Enter on the add row: put the typed gold in the list
  const add = () => {
    setTried(true);
    const w = toGrams(weight);
    const p = purityOf(purity);
    if (!w || decCmp(w, "0") <= 0 || !p) return;
    setLines((l) => [...l, { weight: w, purity: p }]);
    setWeight("");
    setTried(false);
  };
  const removeLast = () => setLines((l) => l.slice(0, -1));
  const reset = () => {
    setLines([]);
    setWeight("");
    setPurity("750");
    setNumber("");
    setAt(-1);
  };
  const open = (i: number) => {
    const d: AlloyDoc | undefined = docs.data?.[i];
    if (!d) return;
    setAt(i);
    setLines(d.lines);
    setBase(d.base);
    setIngot(d.ingot);
    setSilver(d.silver_share);
    setDate(d.date);
    setNumber(d.number);
  };

  const saveSheet = () => {
    if (!enabled || !baseV || !ingotV || !silverOk || !silverV || lines.length === 0) return;
    save.mutate(
      {
        date: date as IsoDate,
        doc_number: number.trim() || undefined,
        lines,
        base: baseV,
        ingot: ingotV,
        silver_share: silverV,
      },
      {
        onSuccess: (r) => {
          toast.add({ title: t("gold.pgops.alloy.saved", { number: r.number }), type: "success" });
          setNumber(r.number);
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  const columns: DataColumn<AlloyLine & { n: number }>[] = [
    { id: "n", header: "#", cell: (l) => l.n },
    { id: "weight", header: t("gold.tags.weight"), cell: (l) => g.grams(l.weight), align: "end" },
    { id: "purity", header: t("gold.assay.purity"), cell: (l) => l.purity, align: "end" },
    {
      id: "del",
      header: "",
      align: "end",
      cell: (l) => (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label={t("gold.pgops.alloy.delete_row")}
          onClick={() => setLines((all) => all.filter((_, i) => i !== l.n - 1))}
        >
          <Trash2 aria-hidden />
        </Button>
      ),
    },
  ];

  const w = (v: DecStr | undefined) => (calc && v ? g.gramsPure(v) : "0");

  return (
    <FormDialog
      open
      wide
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t("gold.pgops.alloy.title")}
      description={t("gold.pgops.alloy.hint")}
      submitLabel={t("gold.pgops.alloy.add_f6")}
      pending={false}
      onSubmit={add}
      testId="alloy-dialog"
    >
      <FKeys onF2={removeLast} onF4={reset} onF7={() => window.print()}>
        <Section title={t("gold.pgops.alloy.sec_save")} cols={3} testId="alloy-sec-save">
          <TextField
            label={t("gold.conversion.date")}
            value={date}
            onChange={setDate}
            type="date"
            testId="alloy-date"
          />
          <TextField
            label={t("gold.pgops.alloy.number")}
            value={number}
            onChange={setNumber}
            dir="ltr"
            testId="alloy-number"
            example={t("gold.example.ref")}
          />
          <div className="flex items-end gap-2">
            <Button type="button" variant="outline" onClick={reset} data-testid="alloy-new">
              <FilePlus aria-hidden />
              {t("gold.pgops.alloy.new")}
            </Button>
            <Button
              type="button"
              variant="outline"
              aria-label={t("gold.pgops.alloy.prev")}
              disabled={(docs.data?.length ?? 0) === 0 || at + 1 >= (docs.data?.length ?? 0)}
              onClick={() => open(at + 1)}
              data-testid="alloy-prev"
            >
              <ChevronRight aria-hidden className="rtl:hidden" />
              <ChevronLeft aria-hidden className="hidden rtl:block" />
            </Button>
            <Button
              type="button"
              variant="outline"
              aria-label={t("gold.pgops.alloy.next")}
              disabled={at <= 0}
              onClick={() => open(at - 1)}
              data-testid="alloy-next"
            >
              <ChevronLeft aria-hidden className="rtl:hidden" />
              <ChevronRight aria-hidden className="hidden rtl:block" />
            </Button>
          </div>
        </Section>

        <Section title={t("gold.pgops.alloy.sec_add")} testId="alloy-sec-add">
          <TextField
            example={t("gold.example.weight")}
            label={t("gold.tags.weight")}
            weigh
            value={weight}
            onChange={setWeight}
            dir="ltr"
            inputMode="decimal"
            entry="weight"
            error={tried && !toGrams(weight) ? t("gold.validation.required") : null}
            autoFocus
            testId="alloy-weight"
          />
          <TextField
            example={t("gold.example.ayar")}
            label={t("gold.assay.purity")}
            value={purity}
            onChange={setPurity}
            dir="ltr"
            inputMode="decimal"
            entry="ayar"
            error={tried && !purityOf(purity) ? t("gold.error.assay.purity") : null}
            testId="alloy-purity"
          />
        </Section>

        <Section title={t("gold.pgops.alloy.sec_list")} cols={1} testId="alloy-sec-list">
          <DataTable
            viewKey="gold-alloy-1"
            testId="alloy-lines"
            caption={t("gold.pgops.alloy.sec_list")}
            columns={columns}
            rows={lines.map((l, i) => ({ ...l, n: i + 1 }))}
            rowId={(l) => String(l.n)}
            emptyText={t("gold.pgops.alloy.empty")}
          />
        </Section>

        <Section title={t("gold.pgops.alloy.sec_settings")} cols={3} testId="alloy-sec-settings">
          <ReadOut label={t("gold.pgops.alloy.total")} value={w(calc?.totalWeight)} testId="alloy-total" />
          <TextField
            example={t("gold.example.weight")}
            label={t("gold.pgops.alloy.base")}
            value={base}
            onChange={setBase}
            dir="ltr"
            inputMode="decimal"
            entry="ayar"
            error={baseV ? null : t("gold.error.assay.purity")}
            testId="alloy-base"
          />
          <TextField
            example={t("gold.example.weight")}
            label={t("gold.pgops.alloy.ingot")}
            value={ingot}
            onChange={setIngot}
            dir="ltr"
            inputMode="decimal"
            entry="ayar"
            error={ingotV ? null : t("gold.error.assay.purity")}
            testId="alloy-ingot"
          />
          <TextField
            example={t("gold.example.percent")}
            label={t("gold.pgops.alloy.silver_share")}
            value={silver}
            onChange={setSilver}
            dir="ltr"
            inputMode="decimal"
            entry="percent"
            error={silverOk ? null : t("gold.validation.required")}
            testId="alloy-silver-share"
          />
          <ReadOut label={t("gold.pgops.alloy.at_base")} value={w(calc?.atBase)} testId="alloy-at-base" />
        </Section>

        <Section title={t("gold.pgops.alloy.sec_result")} cols={3} testId="alloy-sec-result">
          <ReadOut label={t("gold.pgops.alloy.ingot_load")} value={w(calc?.ingotLoad)} testId="alloy-ingot-load" />
          <ReadOut label={t("gold.pgops.alloy.alloy_load")} value={w(calc?.alloyLoad)} testId="alloy-alloy-load" />
          <ReadOut label={t("gold.pgops.alloy.silver_load")} value={w(calc?.silverLoad)} testId="alloy-silver-load" />
          <ReadOut label={t("gold.pgops.alloy.copper_load")} value={w(calc?.copperLoad)} testId="alloy-copper-load" />
          <ReadOut
            label={t("gold.pgops.alloy.average")}
            value={calc ? `${calc.average} ‰` : "0"}
            testId="alloy-average"
          />
        </Section>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-small">
            <Checkbox checked={enabled} onCheckedChange={(v) => setEnabled(v === true)} data-testid="alloy-enable" />
            {t("gold.pgops.alloy.enable_save")}
          </label>
          <Button
            type="button"
            variant="outline"
            disabled={!enabled || lines.length === 0 || save.isPending}
            onClick={saveSheet}
            data-testid="alloy-save"
          >
            {t("gold.pgops.alloy.save")}
          </Button>
          <Button type="button" variant="outline" onClick={reset} data-testid="alloy-reset">
            <RotateCcw aria-hidden />
            {t("gold.pgops.alloy.reset_f4")}
          </Button>
          <Button type="button" variant="outline" onClick={() => window.print()} data-testid="alloy-print">
            <Printer aria-hidden />
            {t("gold.pgops.print_f3")}
          </Button>
        </div>
      </FKeys>
    </FormDialog>
  );
}
