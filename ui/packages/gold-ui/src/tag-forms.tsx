import { decCmp, parseUserDecimal, toUserDecimal, type IntStr } from "@sarbast/client-core";
import type { GoldTag, GoldTagInput, Karat } from "@sarbast/client-gold";
import { useT } from "@sarbast/i18n";
import { Button, matchKey, PhotoField, useToast } from "@sarbast/ui-kit";
import { Plus, Trash2 } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { KARATS, toGrams, toMinor, useGoldErrorText, useGoldFormat, useGoldMutation, useGoldQuery, useListNames, usePartyOptions } from "./lib";
import { wageFrom } from "./making";
import { FormDialog, SelectField, TextField } from "./ui";

interface Draft {
  key: number;
  tag: string;
  name: string;
  category: string;
  karat: string;
  weight: string;
  wage_mode: GoldTag["wage_mode"];
  wage: string;
  stone: string;
  kind: NonNullable<GoldTag["kind"]>;
  colour: string;
  size: string;
  showcase: string;
  maker: string;
  /** The making-charge rule that fills the wage; "" when typed by hand. */
  making: string;
}

const blank = (key: number, from?: Draft): Draft => ({
  key,
  tag: "",
  name: from?.name ?? "",
  category: from?.category ?? "",
  karat: from?.karat ?? "18",
  weight: "",
  wage_mode: from?.wage_mode ?? "per_gram",
  wage: from?.wage ?? "",
  stone: "",
  kind: from?.kind ?? "plain",
  colour: from?.colour ?? "",
  size: "",
  showcase: from?.showcase ?? "",
  maker: from?.maker ?? "",
  making: from?.making ?? "",
});

export const TAG_KINDS = ["plain", "stones", "jewel"] as const;

/** An empty money box is zero; anything else must be a non-negative amount. */
function money(text: string) {
  const minor = text.trim() ? toMinor(text) : toMinor("0");
  return minor === null || minor.startsWith("-") ? null : minor;
}

function toInput(d: Draft): GoldTagInput | null {
  const weight = toGrams(d.weight);
  const wage_minor = money(d.wage);
  const stone_minor = money(d.stone);
  if (!d.name.trim() || weight === null || parseUserDecimal(d.weight) === null || decCmp(weight, "0") <= 0) return null;
  if (wage_minor === null || stone_minor === null) return null;
  return {
    ...(d.tag.trim() ? { tag: d.tag.trim() } : {}),
    name: d.name.trim(),
    category: d.category.trim(),
    karat: Number(d.karat) as Karat,
    weight,
    wage_mode: d.wage_mode,
    wage_minor,
    stone_minor,
    kind: d.kind,
    colour: d.colour.trim(),
    size: d.size.trim(),
    showcase: d.showcase.trim(),
    maker: d.maker.trim(),
  };
}

function PieceFields({
  draft,
  set,
  showErrors,
  withTag,
  autoFocus,
}: {
  draft: Draft;
  set: (patch: Partial<Draft>) => void;
  showErrors: boolean;
  withTag: boolean;
  autoFocus?: boolean;
}) {
  const t = useT();
  const madeNames = useListNames("made_name");
  const colours = useListNames("colour");
  const sizes = useListNames("ring_size");
  const showcases = useListNames("showcase");
  const g = useGoldFormat();
  const weight = toGrams(draft.weight);
  const rules = useGoldQuery("gold.making.list", {}).data ?? [];
  const rates = useGoldQuery("gold.rate.today", {}).data?.karats ?? [];
  /** Keeps the wage of a rule right when the rule, karat or weight changes. */
  const change = (patch: Partial<Draft>) => {
    const next = { ...draft, ...patch };
    const rule = rules.find((r) => r.id === next.making);
    const sell = rates.find((r) => r.karat === Number(next.karat))?.sell.minor;
    set({ ...patch, ...(rule ? wageFrom(rule, next.weight, sell) : null) });
  };
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <TextField
        label={t("gold.tags.name")}
        value={draft.name}
        onChange={(name) => set({ name })}
        error={showErrors && !draft.name.trim() ? t("gold.validation.required") : null}
        required
        autoFocus={autoFocus}
        testId="tag-name"
        suggestions={madeNames}
      />
      <TextField label={t("gold.tags.category")} value={draft.category} onChange={(category) => set({ category })} />
      <SelectField
        label={t("gold.tags.karat")}
        value={draft.karat}
        onChange={(karat) => change({ karat })}
        options={KARATS.map((k) => ({ value: String(k), label: g.karat(k) }))}
      />
      <TextField
        label={t("gold.tags.weight")}
        weigh
        value={draft.weight}
        onChange={(w) => change({ weight: w })}
        error={showErrors && (weight === null || decCmp(weight, "0") <= 0) ? t("gold.validation.positive") : null}
        required
        dir="ltr"
        inputMode="decimal"
        testId="tag-weight"
      />
      {rules.length > 0 ? (
        <SelectField
          label={t("gold.making.apply")}
          value={draft.making}
          onChange={(making) => change({ making })}
          options={[
            { value: "", label: t("gold.making.manual") },
            ...rules.map((r) => ({ value: r.id, label: `${r.code} · ${r.name}` })),
          ]}
          testId="tag-making"
        />
      ) : null}
      <SelectField
        label={t("gold.tags.wage_mode")}
        value={draft.wage_mode}
        onChange={(m) => set({ wage_mode: m as GoldTag["wage_mode"], making: "" })}
        options={[
          { value: "per_gram", label: t("gold.tags.wage_per_gram") },
          { value: "fixed", label: t("gold.tags.wage_fixed") },
        ]}
      />
      <TextField
        label={t("gold.tags.wage")}
        value={draft.wage}
        onChange={(wage) => set({ wage, making: "" })}
        error={showErrors && money(draft.wage) === null ? t("gold.validation.number") : null}
        dir="ltr"
        inputMode="decimal"
      />
      <TextField
        label={t("gold.tags.stone")}
        value={draft.stone}
        onChange={(stone) => set({ stone })}
        error={showErrors && money(draft.stone) === null ? t("gold.validation.number") : null}
        dir="ltr"
        inputMode="decimal"
      />
      <SelectField
        label={t("gold.tags.kind")}
        value={draft.kind}
        onChange={(kind) => set({ kind: kind as Draft["kind"] })}
        options={TAG_KINDS.map((k) => ({ value: k, label: t(`gold.tags.kind.${k}`) }))}
        testId="tag-kind"
      />
      <TextField
        label={t("gold.tags.colour")}
        value={draft.colour}
        onChange={(colour) => set({ colour })}
        suggestions={colours}
      />
      <TextField label={t("gold.tags.size")} value={draft.size} onChange={(size) => set({ size })} suggestions={sizes} />
      <TextField
        label={t("gold.tags.showcase")}
        value={draft.showcase}
        onChange={(showcase) => set({ showcase })}
        suggestions={showcases}
        testId="tag-showcase"
      />
      <TextField label={t("gold.tags.maker")} value={draft.maker} onChange={(maker) => set({ maker })} />
      {withTag ? (
        <TextField
          label={t("gold.tags.tag")}
          value={draft.tag}
          onChange={(tag) => set({ tag })}
          hint={t("gold.tags.tag_hint")}
          dir="ltr"
        />
      ) : null}
    </div>
  );
}

/** Batch intake: opening stock, or pieces received from a supplier. Insert adds the next piece. */
export function IntakeDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const parties = usePartyOptions();
  const intake = useGoldMutation("gold.tag.intake");
  const [supplier, setSupplier] = useState("");
  const [supplierWage, setSupplierWage] = useState("");
  const [rows, setRows] = useState<Draft[]>([blank(1)]);
  const [showErrors, setShowErrors] = useState(false);

  const add = () => setRows((r) => [...r, blank((r.at(-1)?.key ?? 0) + 1, r.at(-1))]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Insert" && !matchKey(e.nativeEvent, "newRecord")) return;
    e.preventDefault();
    e.stopPropagation();
    add();
  };
  const submit = () => {
    const inputs = rows.map(toInput);
    const valid = inputs.filter((x): x is GoldTagInput => x !== null);
    setShowErrors(true);
    const wageMinor = supplier && supplierWage.trim() ? toMinor(supplierWage) : "0";
    if (valid.length !== rows.length || wageMinor === null) return;
    intake.mutate(
      {
        party_id: supplier || null,
        rows: valid,
        note: "",
        supplier_wage_minor: wageMinor === "0" ? undefined : (wageMinor as IntStr),
      },
      {
        onSuccess: (r) => {
          toast.add({ title: t("gold.tags.intake_saved", { codes: r.tags.join(", ") }), type: "success" });
          onClose();
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("gold.tags.intake")}
      description={t("gold.tags.intake_hint")}
      submitLabel={t("gold.common.save")}
      pending={intake.isPending}
      onSubmit={submit}
      testId="tag-intake"
      wide
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: catches Insert from the fields inside */}
      <div className="flex flex-col gap-4" onKeyDown={onKeyDown}>
        <SelectField
          label={t("gold.tags.source")}
          value={supplier}
          onChange={setSupplier}
          options={[{ value: "", label: t("gold.tags.source_opening") }, ...parties]}
          testId="intake-source"
        />
        {supplier ? (
          <TextField
            label={t("gold.tags.supplier_wage")}
            value={supplierWage}
            onChange={setSupplierWage}
            dir="ltr"
            inputMode="numeric"
            error={supplierWage.trim() && toMinor(supplierWage) === null ? t("gold.error.generic") : null}
            testId="intake-supplier-wage"
          />
        ) : null}
        {rows.map((row, i) => (
          <fieldset key={row.key} className="flex flex-col gap-2 rounded-lg border p-3">
            <legend className="px-1 text-caption text-muted-foreground">
              {t("gold.tags.piece", { n: String(i + 1) })}
              {toGrams(row.weight) ? ` · ${g.grams(toGrams(row.weight) ?? "0")}` : ""}
            </legend>
            <PieceFields
              draft={row}
              set={(patch) => setRows((r) => r.map((x) => (x.key === row.key ? { ...x, ...patch } : x)))}
              showErrors={showErrors}
              withTag
              autoFocus
            />
            {rows.length > 1 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="self-end"
                onClick={() => setRows((r) => r.filter((x) => x.key !== row.key))}
              >
                <Trash2 aria-hidden />
                {t("gold.tags.remove_piece")}
              </Button>
            ) : null}
          </fieldset>
        ))}
        <Button type="button" variant="outline" onClick={add} data-testid="intake-add">
          <Plus aria-hidden />
          {t("gold.tags.add_piece")}
        </Button>
      </div>
    </FormDialog>
  );
}

/** Correct one piece that is still in stock. */
export function EditTagDialog({ tag, onClose }: { tag: GoldTag; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const update = useGoldMutation("gold.tag.update");
  const major = (minor: string) => (minor === "0" ? "" : minor);
  const [draft, setDraft] = useState<Draft>({
    key: 0,
    tag: "",
    name: tag.name,
    category: tag.category,
    karat: String(tag.karat),
    weight: toUserDecimal(tag.weight),
    wage_mode: tag.wage_mode,
    wage: major(tag.wage.minor),
    stone: major(tag.stone.minor),
    kind: tag.kind ?? "plain",
    colour: tag.colour ?? "",
    size: tag.size ?? "",
    showcase: tag.showcase ?? "",
    maker: tag.maker ?? "",
    making: "",
  });
  const [showErrors, setShowErrors] = useState(false);
  const submit = () => {
    const input = toInput(draft);
    setShowErrors(true);
    if (!input) return;
    update.mutate(
      { ...input, id: tag.id },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.tags.updated"), type: "success" });
          onClose();
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${t("gold.tags.edit")} ${tag.tag}`}
      submitLabel={t("gold.common.save")}
      pending={update.isPending}
      onSubmit={submit}
      testId="tag-edit"
      wide
    >
      <PieceFields
        draft={draft}
        set={(patch) => setDraft((d) => ({ ...d, ...patch }))}
        showErrors={showErrors}
        withTag={false}
      />
      <TagPhoto tag={tag} />
    </FormDialog>
  );
}

/** The picture of a piece; saved as soon as it is picked, apart from the rest of the form. */
function TagPhoto({ tag }: { tag: GoldTag }) {
  const toast = useToast();
  const errorText = useGoldErrorText();
  const [has, setHas] = useState(tag.has_photo === true);
  const photo = useGoldQuery("gold.tag.photo", { id: tag.id });
  const save = useGoldMutation("gold.tag.set_photo");
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  return (
    <PhotoField
      url={has ? photo.data?.data_url : null}
      alt={`${tag.tag} ${tag.name}`}
      busy={save.isPending}
      onError={fail}
      onChange={(next) =>
        save.mutate({ id: tag.id, photo: next }, { onSuccess: (r) => setHas(r.has_photo), onError: fail })
      }
    />
  );
}
