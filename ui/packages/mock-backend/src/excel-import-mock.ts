import type {
  CoreCapabilityTable,
  ExcelApplyResult,
  ExcelApplySkip,
  ExcelChange,
  ExcelChangeset,
  ExcelChangesetDetail,
  ExcelRun,
  ExcelSide,
} from "@sarbast/client-core";
type In<K extends keyof CoreCapabilityTable> = CoreCapabilityTable[K]["input"];
type Out<K extends keyof CoreCapabilityTable> = CoreCapabilityTable[K]["output"];
export interface ExcelImportHandlers {
  "core.excel.ingest": (i: In<"core.excel.ingest">) => Out<"core.excel.ingest">;
  "core.excel.changeset.get": (i: In<"core.excel.changeset.get">) => Out<"core.excel.changeset.get">;
  "core.excel.changeset.list": (i: In<"core.excel.changeset.list">) => Out<"core.excel.changeset.list">;
  "core.excel.apply": (i: In<"core.excel.apply">) => Out<"core.excel.apply">;
  "core.excel.undo": (i: In<"core.excel.undo">) => Out<"core.excel.undo">;
}
interface Stored {
  detail: ExcelChangesetDetail;
  /** Change ids that the apply wrote, for undo. */
  applied: string[];
}
function fld(
  key: string,
  label: string,
  cls: ExcelChange["fields"][number]["class"],
  base: string,
  app: string,
  excel: string,
) {
  return { key, label, class: cls, base, app, excel, excel_raw: excel, app_raw: app, base_raw: base };
}
/** A realistic synthetic changeset: one row of each kind. A file name with "mass" also flags a mass removal. */
function sampleChanges(): ExcelChange[] {
  return [
    {
      id: "c1",
      kind: "update",
      row_no: 3,
      record_id: "rec-ring",
      label: "Gold ring 18K",
      base_ver: 4,
      app_ver: 4,
      selected: true,
      messages: [],
      fields: [
        fld("sale_price", "Sale price", "excel_only", "120.000", "120.000", "135.000"),
        fld("note", "Note", "app_only", "", "Display case", ""),
      ],
    },
    {
      id: "c2",
      kind: "conflict",
      row_no: 5,
      record_id: "rec-ahmad",
      label: "Ahmad Karimi",
      base_ver: 2,
      app_ver: 3,
      selected: false,
      messages: [],
      fields: [
        fld("phone", "Phone", "conflict", "0750 111 2233", "0750 111 4455", "0750 111 6677"),
        fld("city", "City", "excel_only", "Erbil", "Erbil", "Sulaymaniyah"),
        fld("name", "Name", "unchanged", "Ahmad Karimi", "Ahmad Karimi", "Ahmad Karimi"),
      ],
    },
    {
      id: "c3",
      kind: "insert",
      row_no: 9,
      record_id: null,
      label: "Silver chain 45cm",
      base_ver: 0,
      app_ver: 0,
      selected: true,
      messages: [],
      fields: [
        fld("name", "Name", "excel_only", "", "", "Silver chain 45cm"),
        fld("sale_price", "Sale price", "excel_only", "", "", "48.000"),
      ],
    },
    {
      id: "c4",
      kind: "remove",
      row_no: 11,
      record_id: "rec-bracelet",
      label: "Old bracelet",
      base_ver: 1,
      app_ver: 1,
      selected: true,
      messages: [],
      fields: [fld("name", "Name", "excel_only", "Old bracelet", "Old bracelet", "")],
    },
    {
      id: "c6",
      kind: "restore",
      row_no: 13,
      record_id: "rec-anklet",
      label: "Old anklet",
      base_ver: 2,
      app_ver: 2,
      selected: false,
      messages: ["restore_party"],
      fields: [],
    },
    {
      id: "c5",
      kind: "invalid",
      row_no: 12,
      record_id: "rec-pendant",
      label: "Pendant",
      base_ver: 1,
      app_ver: 1,
      selected: false,
      messages: ["not_a_number:sale_price"],
      fields: [fld("sale_price", "Sale price", "invalid", "60.000", "60.000", "sixty")],
    },
  ];
}
/** Mock twin of the five core.excel import capabilities; state lives in the closure (reset on reload). */
export function excelImportHandlers(fail: (code: string) => never, now: () => string): ExcelImportHandlers {
  const sets = new Map<string, Stored>();
  let seq = 0;
  const get = (id: string): Stored => sets.get(id) ?? fail("excel.unknown_changeset");
  const countsOf = (changes: ExcelChange[]) => ({
    rows_in_file: 40,
    baseline_rows: 38,
    update: changes.filter((c) => c.kind === "update").length,
    conflict: changes.filter((c) => c.kind === "conflict").length,
    insert: changes.filter((c) => c.kind === "insert").length,
    remove: changes.filter((c) => c.kind === "remove").length,
    restore: changes.filter((c) => c.kind === "restore").length,
    invalid: changes.filter((c) => c.kind === "invalid").length,
    fields_unchanged: 31,
    fields_app_only: 1,
    fields_both_same: 0,
  });
  const run = (kind: string, counts: Record<string, number>): ExcelRun => ({ kind, at: now(), counts });
  return {
    "core.excel.ingest": ({ bytes_b64, file_name }) => {
      if (!bytes_b64) fail("excel.bytes_required");
      seq += 1;
      const changes = sampleChanges();
      const mass = (file_name ?? "").toLowerCase().includes("mass");
      const changeset: ExcelChangeset = {
        id: `cs-${seq}`,
        workbook_id: "wb-gold-items",
        generation: seq,
        model: "gold.item",
        rel_path: "02-Catalog/Gold-Items.xlsx",
        file_name: file_name ?? "Gold-Items.xlsx",
        ingested_at: now(),
        counts: countsOf(changes),
        warnings: mass ? ["mass_removal:12"] : [],
        mass_removal: mass,
        source: "manual",
        state: "staged",
      };
      const detail: ExcelChangesetDetail = { changeset, changes, last_run: null };
      sets.set(changeset.id, { detail, applied: [] });
      return detail;
    },
    "core.excel.changeset.get": ({ changeset_id }) => get(changeset_id).detail,
    "core.excel.changeset.list": () => ({
      changesets: [...sets.values()]
        .map((s) => s.detail.changeset)
        .reverse()
        .slice(0, 30),
    }),
    "core.excel.apply": ({ changeset_id, rows, confirm_removals }) => {
      const stored = get(changeset_id);
      const { changeset, changes } = stored.detail;
      if (changeset.state !== "staged") fail("excel.changeset_not_staged");
      const picked: { change_id: string; fields?: Record<string, ExcelSide> }[] =
        rows ?? changes.filter((c) => c.selected).map((c) => ({ change_id: c.id }));
      if (changeset.mass_removal && !confirm_removals) {
        const byId = new Map(changes.map((c) => [c.id, c]));
        if (picked.some((r) => byId.get(r.change_id)?.kind === "remove")) fail("excel.confirm_removals");
      }
      const skipped: ExcelApplySkip[] = [];
      const done: string[] = [];
      for (const row of picked) {
        const change = changes.find((c) => c.id === row.change_id);
        if (!change) skipped.push({ change_id: row.change_id, reason: "unknown_change" });
        else if (change.kind === "invalid")
          skipped.push({ change_id: change.id, reason: "rejected", messages: change.messages });
        else if (change.kind === "conflict" && !Object.values(row.fields ?? {}).includes("excel"))
          skipped.push({ change_id: change.id, reason: "nothing_to_apply" });
        else done.push(change.id);
      }
      stored.applied = done;
      changeset.state = "applied";
      stored.detail.last_run = run("apply", { applied: done.length, skipped: skipped.length });
      const result: ExcelApplyResult = { run_id: `run-${seq}-apply`, applied: done.length, skipped, changeset_id };
      return result;
    },
    "core.excel.undo": ({ changeset_id }) => {
      const stored = get(changeset_id);
      if (stored.detail.changeset.state !== "applied") fail("excel.nothing_to_undo");
      const undone = stored.applied.length;
      stored.detail.changeset.state = "undone";
      stored.detail.last_run = run("undo", { undone });
      stored.applied = [];
      return { run_id: `run-${seq}-undo`, undone, skipped: [], changeset_id };
    },
  };
}
