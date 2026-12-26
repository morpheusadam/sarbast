import { intStr, isoDate } from "@sarbast/client-core";
import { baseUnit, currencyScale, type MessageKey, useT } from "@sarbast/i18n";
import {
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useLastUsed,
  useToast,
} from "@sarbast/ui-kit";
import { useMemo, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useQuotedRates, workingDate } from "../lib";
import { Panel, Screen, SelectField, TextField, toMinor } from "../ui";
import { baseFromRate } from "./opening-logic";
import {
  autoMap,
  IMPORT_FIELDS,
  IMPORT_PRESETS,
  type ImportField,
  isCutoffDate,
  loadMemory,
  type MapContext,
  type Mapping,
  mapRows,
  mappingProblem,
  openingLines,
  parseTable,
  planImport,
  presetById,
  saveMemory,
  tieOut,
} from "./import-mapping";

type Step = "source" | "upload" | "map" | "preview" | "done";
const STEPS: readonly Step[] = ["source", "upload", "map", "preview"];
const NONE = "-1";

/** Import wizard: source, upload, column mapping, a dry-run preview with errors, then ONE opening batch. */
export function ImportWizardScreen() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const settings = useCoreQuery("core.settings.get", {}).data;
  const createParty = useCoreMutation("core.party.create");
  const postOpening = useCoreMutation("core.opening.post");
  const [step, setStep] = useState<Step>("source");
  const [presetId, setPresetId] = useLastUsed(
    "import.preset",
    IMPORT_PRESETS.map((p) => p.id),
    "generic",
  );
  const [text, setText] = useState("");
  const [mapping, setMapping] = useState<Mapping>({});
  const [cutoff, setCutoff] = useState<string>(workingDate());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ created: number; posted: number } | null>(null);

  const preset = presetById(presetId);
  const company = `${globalThis.location?.host ?? "app"}:${settings?.company.name ?? ""}`;
  const store = globalThis.localStorage;
  const table = useMemo(() => parseTable(text), [text]);
  // every foreign rate comes from the central rate service for the cutoff day
  const foreign = (useCoreQuery("core.currency.list", {}).data ?? [])
    .filter((c) => c.active && !c.base)
    .map((c) => c.code);
  const quoted = useQuotedRates(foreign, isoDate(cutoff));
  const rates = quoted.rows;

  const ctx: MapContext = {
    source: preset.source,
    baseUnit: baseUnit(),
    sign: preset.sign,
    toMinor: (v, unit) => toMinor(v, unit),
    baseOf: (amount, unit) => {
      const v = baseFromRate(amount, unit, rates, isoDate(cutoff), currencyScale(baseUnit()));
      return v ? toMinor(v, baseUnit()) : null;
    },
  };
  const memory = store ? loadMemory(store, company) : { keys: [], parties: {}, mappings: {} };
  const rows = useMemo(
    () => (step === "preview" || step === "done" ? mapRows(table, mapping, ctx) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [step, table, mapping, cutoff, presetId, rates],
  );
  const plan = planImport(rows, new Set(memory.keys));
  const tie = tieOut(plan.fresh);
  const problem = mappingProblem(mapping);

  const choosePreset = (id: string) => {
    setPresetId(id);
  };
  const toMap = () => {
    const saved = memory.mappings[preset.id];
    setMapping(saved ?? autoMap(table.headers, preset));
    setStep("map");
  };
  const readFile = async (file: File | undefined) => {
    if (file) setText(await file.text());
  };

  const confirm = async () => {
    if (!isCutoffDate(cutoff) || plan.fresh.length === 0) return;
    setBusy(true);
    try {
      const mem = store ? loadMemory(store, company) : { keys: [], parties: {}, mappings: {} };
      let created = 0;
      for (const r of plan.fresh) {
        if (mem.parties[r.key]) continue;
        const p = await createParty.mutateAsync({
          name: r.name,
          kind: r.side === "we_owe" ? "supplier" : "customer",
          phone: r.phone,
          phone2: "",
          phone3: "",
          phone4: "",
          group: "",
          city: r.city,
          credit_limit_minor: null,
          tax_id: "",
          address: "",
          notes: preset.source,
        });
        mem.parties[r.key] = p.id;
        created += 1;
        if (store) saveMemory(store, company, mem);
      }
      const lines = openingLines(plan.fresh, new Map(Object.entries(mem.parties)));
      if (lines.length) {
        await postOpening.mutateAsync({
          date: isoDate(cutoff),
          memo: t("core.import_wizard.memo", { source: t(preset.labelKey as never) }),
          kind: "opening",
          lines: lines.map((l) => ({ ...l, amount_minor: intStr(l.amount_minor) })),
        } as never);
      }
      mem.keys = [...mem.keys, ...plan.fresh.map((r) => r.key)];
      mem.mappings[preset.id] = mapping;
      if (store) saveMemory(store, company, mem);
      setResult({ created, posted: lines.length });
      setStep("done");
      toast.add({ title: t("core.import_wizard.done_toast"), type: "success" });
    } catch (e) {
      toast.add({ title: errorText(e), type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const idx = STEPS.indexOf(step);
  return (
    <Screen title={t("core.import_wizard.title")} description={t("core.import_wizard.hint")} testId="import-wizard">
      {quoted.stale.length > 0 ? (
        <div
          role="status"
          className="rounded-lg border border-warning/40 bg-warning/10 p-2 text-caption"
          data-testid="rates-stale"
        >
          {t("core.rates.stale_warning", { units: quoted.stale.join(", ") })}
        </div>
      ) : null}
      {step !== "done" ? (
        <ol className="flex flex-wrap gap-2 text-caption" data-testid="import-steps">
          {STEPS.map((s, i) => (
            <li key={s} className={i === idx ? "font-semibold" : "text-muted-foreground"}>
              {i + 1}. {t(`core.import_wizard.step.${s}` as MessageKey)}
            </li>
          ))}
        </ol>
      ) : null}

      {step === "source" ? (
        <Panel title={t("core.import_wizard.step.source")}>
          <div className="flex flex-col gap-2" role="radiogroup" data-testid="import-source">
            {IMPORT_PRESETS.map((p) => (
              <label key={p.id} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="import-source"
                  checked={presetId === p.id}
                  onChange={() => choosePreset(p.id)}
                  data-testid={`import-source-${p.id}`}
                />
                {t(p.labelKey as never)}
              </label>
            ))}
          </div>
          <div>
            <Button type="button" onClick={() => setStep("upload")} data-testid="import-next">
              {t("core.import_wizard.next")}
            </Button>
          </div>
        </Panel>
      ) : null}

      {step === "upload" ? (
        <Panel title={t("core.import_wizard.step.upload")}>
          <p className="text-caption text-muted-foreground">{t("core.import_wizard.upload_hint")}</p>
          <input
            type="file"
            accept=".csv,.tsv,.txt"
            onChange={(e) => void readFile(e.target.files?.[0])}
            data-testid="import-file"
            aria-label={t("core.import_wizard.file")}
          />
          <textarea
            className="min-h-40 w-full rounded-md border bg-background p-2 font-mono text-caption"
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label={t("core.import_wizard.paste")}
            data-testid="import-text"
          />
          <TextField
            label={t("core.import_wizard.cutoff")}
            value={cutoff}
            onChange={setCutoff}
            testId="import-cutoff"
            hint={t("core.import_wizard.cutoff_hint")}
            example={t("core.example.date_hint")}
          />
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={() => setStep("source")}>
              {t("core.import_wizard.back")}
            </Button>
            <Button
              type="button"
              disabled={table.rows.length === 0 || !isCutoffDate(cutoff)}
              onClick={toMap}
              data-testid="import-next"
            >
              {t("core.import_wizard.next")}
            </Button>
          </div>
        </Panel>
      ) : null}

      {step === "map" ? (
        <Panel title={t("core.import_wizard.step.map")}>
          <p className="text-caption text-muted-foreground">{t("core.import_wizard.map_hint")}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {IMPORT_FIELDS.map((f: ImportField) => (
              <SelectField
                key={f}
                label={t(`core.import_wizard.field.${f}`)}
                value={String(mapping[f] ?? NONE)}
                onChange={(val) => {
                  const v = Number(val);
                  setMapping((m) => {
                    const n = { ...m };
                    if (v < 0) delete n[f];
                    else n[f] = v;
                    return n;
                  });
                }}
                options={[
                  { value: NONE, label: t("core.import_wizard.field.none") },
                  ...table.headers.map((h, i) => ({ value: String(i), label: h })),
                ]}
                searchable
                testId={`import-map-${f}`}
              />
            ))}
          </div>
          {problem ? (
            <p className="text-caption text-destructive" role="alert" data-testid="import-map-problem">
              {t(`core.import_wizard.problem.${problem}`)}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={() => setStep("upload")}>
              {t("core.import_wizard.back")}
            </Button>
            <Button
              type="button"
              disabled={problem !== null}
              onClick={() => setStep("preview")}
              data-testid="import-next"
            >
              {t("core.import_wizard.next")}
            </Button>
          </div>
        </Panel>
      ) : null}

      {step === "preview" ? (
        <Panel title={t("core.import_wizard.step.preview")} testId="import-preview">
          <p className="text-caption" data-testid="import-counts">
            {t("core.import_wizard.counts", {
              fresh: plan.fresh.length,
              already: plan.already.length,
              invalid: plan.invalid.length,
            })}
          </p>
          <p className="text-caption text-muted-foreground">{t("core.import_wizard.dry_run")}</p>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>#</TableHead>
                  <TableHead>{t("core.import_wizard.field.name")}</TableHead>
                  <TableHead>{t("core.import_wizard.side")}</TableHead>
                  <TableHead>{t("core.import_wizard.amount")}</TableHead>
                  <TableHead>{t("core.import_wizard.status")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.line} data-testid={`import-row-${r.line}`}>
                    <TableCell>{r.line}</TableCell>
                    <TableCell>{r.name}</TableCell>
                    <TableCell>{r.side ? t(`core.import_wizard.side.${r.side}`) : "-"}</TableCell>
                    <TableCell>
                      {r.amountMinor} {r.unit}
                    </TableCell>
                    <TableCell>
                      {r.errors.length
                        ? r.errors.map((e) => t(`core.import_wizard.error.${e}`)).join(", ")
                        : memory.keys.includes(r.key)
                          ? t("core.import_wizard.status.already")
                          : t("core.import_wizard.status.ok")}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div data-testid="import-tieout">
            <h3 className="text-body font-semibold">{t("core.import_wizard.tieout")}</h3>
            {tie.map((x) => (
              <p key={x.unit} className="text-caption">
                {x.unit}: {t("core.import_wizard.tieout_row", { owes: x.owesUs, owe: x.weOwe, net: x.net })}
              </p>
            ))}
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={() => setStep("map")}>
              {t("core.import_wizard.back")}
            </Button>
            <Button
              type="button"
              disabled={busy || plan.fresh.length === 0}
              onClick={() => void confirm()}
              data-testid="import-confirm"
            >
              {t("core.import_wizard.confirm", { count: plan.fresh.length })}
            </Button>
          </div>
        </Panel>
      ) : null}

      {step === "done" && result ? (
        <Panel title={t("core.import_wizard.done_title")} testId="import-done">
          <p>{t("core.import_wizard.done_body", { created: result.created, posted: result.posted })}</p>
          <div>
            <Button type="button" onClick={() => setStep("source")}>
              {t("core.import_wizard.again")}
            </Button>
          </div>
        </Panel>
      ) : null}
    </Screen>
  );
}
