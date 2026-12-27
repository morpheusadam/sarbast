import { useFormat, useT } from "@sarbast/i18n";
import { Button } from "@sarbast/ui-kit";
import { Wrench } from "lucide-react";
import { useState } from "react";
import { useGoldMutation } from "./lib";
import { FormDialog, LookupField, TextField } from "./ui";
import { PickField } from "./pick-field";

const MONEY = ["wage_minor", "stone_minor", "cost_minor"] as const;
const TEXT = ["colour", "size", "maker", "category", "name"] as const;
const OPS = ["set", "add", "sub", "add_pct", "sub_pct", "div"] as const;
type Field = (typeof MONEY)[number] | (typeof TEXT)[number];
type Op = (typeof OPS)[number];

/** Jewel tools: change one field on every piece in stock at once (or only the listed codes). */
function ToolsDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const fmt = useFormat();
  const run = useGoldMutation("gold.tag.bulk_update");
  const [field, setField] = useState<Field>("wage_minor");
  const [op, setOp] = useState<Op>("add_pct");
  const [value, setValue] = useState("");
  const [codes, setCodes] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const isMoney = (MONEY as readonly string[]).includes(field);
  const list = codes
    .split(/[\s,;]+/)
    .map((c) => c.trim())
    .filter(Boolean);
  const go = (dry: boolean) =>
    run.mutate(
      { field, op: isMoney ? op : "set", value, ...(list.length ? { codes: list } : {}), dry_run: dry },
      {
        onSuccess: (r) =>
          setResult(
            t(dry ? "gold.tools.preview" : "gold.tools.done", {
              count: fmt.number(String(r.changed)),
              skipped: fmt.number(String(r.skipped)),
            }),
          ),
      },
    );
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("gold.tools.title")}
      description={t("gold.tools.hint")}
      submitLabel={t("gold.tools.apply")}
      pending={run.isPending}
      onSubmit={() => go(false)}
      testId="tag-tools"
    >
      <PickField
        label={t("gold.tools.field")}
        value={field}
        onChange={(v) => {
          setField(v as Field);
          setResult(null);
        }}
        options={[...MONEY, ...TEXT].map((f) => ({ value: f, label: t(`gold.tools.f.${f}`) }))}
        testId="tools-field"
        autoFocus
      />
      {isMoney ? (
        <LookupField
          label={t("gold.tools.op")}
          value={op}
          onChange={(v) => setOp(v as Op)}
          options={OPS.map((o) => ({ value: o, label: t(`gold.tools.o.${o}`) }))}
          testId="tools-op"
        />
      ) : null}
      <TextField
        label={t("gold.tools.value")}
        value={value}
        onChange={(v) => {
          setValue(v);
          setResult(null);
        }}
        inputMode={isMoney ? "decimal" : "text"}
        entry={isMoney ? (op.endsWith("_pct") ? "percent" : "money") : undefined}
        example={isMoney ? t("gold.example.amount") : t("gold.example.item")}
        required
        testId="tools-value"
      />
      <TextField
        label={t("gold.tools.codes")}
        hint={t("gold.tools.codes_hint")}
        value={codes}
        onChange={setCodes}
        dir="ltr"
        testId="tools-codes"
        example={t("gold.example.code")}
      />
      <div className="flex items-center gap-3">
        <Button type="button" variant="outline" size="sm" onClick={() => go(true)} data-testid="tools-preview">
          {t("gold.tools.check")}
        </Button>
        {result ? (
          <p className="text-small" role="status" data-testid="tools-result">
            {result}
          </p>
        ) : null}
      </div>
    </FormDialog>
  );
}

/** Toolbar button that opens the jewel tools. */
export function TagTools() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} data-testid="tags-tools">
        <Wrench aria-hidden />
        {t("gold.tools.title")}
      </Button>
      {open ? <ToolsDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}
