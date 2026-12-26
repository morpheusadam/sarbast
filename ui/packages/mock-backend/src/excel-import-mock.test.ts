import { describe, expect, it } from "vitest";
import { excelImportHandlers } from "./excel-import-mock";

class Fail extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
const fail = (code: string): never => {
  throw new Fail(code);
};
const make = () => excelImportHandlers(fail, () => "2026-12-21T10:00:00Z");
const b64 = (s: string) => btoa(s);

describe("excel import mock twin", () => {
  it("ingests a changeset with one row of each kind and lists it", () => {
    const h = make();
    const d = h["core.excel.ingest"]({ bytes_b64: b64("x"), file_name: "Parties.xlsx" });
    expect(d.changeset.state).toBe("staged");
    expect(d.changes.map((c) => c.kind).sort()).toEqual([
      "conflict",
      "insert",
      "invalid",
      "remove",
      "restore",
      "update",
    ]);
    expect(h["core.excel.changeset.list"]({}).changesets[0]?.id).toBe(d.changeset.id);
    expect(h["core.excel.changeset.get"]({ changeset_id: d.changeset.id }).changes).toHaveLength(6);
    expect(d.changeset.counts.restore).toBe(1);
    expect(d.changes.find((c) => c.kind === "restore")?.selected).toBe(false);
  });

  it("applies a restore row only when it is picked", () => {
    const h = make();
    const d = h["core.excel.ingest"]({ bytes_b64: b64("x"), file_name: "a.xlsx" });
    const r = h["core.excel.apply"]({ changeset_id: d.changeset.id, rows: [{ change_id: "c6" }] });
    expect(r.applied).toBe(1);
    expect(r.skipped).toHaveLength(0);
  });

  it("applies selected rows, skips invalid and conflicts without an excel field, then refuses a second apply", () => {
    const h = make();
    const d = h["core.excel.ingest"]({ bytes_b64: b64("x"), file_name: "a.xlsx" });
    const id = d.changeset.id;
    const r = h["core.excel.apply"]({
      changeset_id: id,
      rows: [
        { change_id: "c1" },
        { change_id: "c2", fields: { phone: "app" } },
        { change_id: "c5" },
        { change_id: "zzz" },
      ],
    });
    expect(r.applied).toBe(1);
    expect(r.skipped.map((s) => s.reason).sort()).toEqual(["nothing_to_apply", "rejected", "unknown_change"]);
    expect(h["core.excel.changeset.get"]({ changeset_id: id }).changeset.state).toBe("applied");
    expect(() => h["core.excel.apply"]({ changeset_id: id })).toThrow(/changeset_not_staged/);
  });

  it("takes the excel side of a conflict field", () => {
    const h = make();
    const id = h["core.excel.ingest"]({ bytes_b64: b64("x") }).changeset.id;
    const r = h["core.excel.apply"]({ changeset_id: id, rows: [{ change_id: "c2", fields: { phone: "excel" } }] });
    expect(r.applied).toBe(1);
  });

  it("needs confirm_removals for a mass removal, then undoes only an applied changeset", () => {
    const h = make();
    const id = h["core.excel.ingest"]({ bytes_b64: b64("x"), file_name: "mass.xlsx" }).changeset.id;
    expect(() => h["core.excel.apply"]({ changeset_id: id, rows: [{ change_id: "c4" }] })).toThrow(/confirm_removals/);
    expect(() => h["core.excel.undo"]({ changeset_id: id })).toThrow(/nothing_to_undo/);
    h["core.excel.apply"]({ changeset_id: id, rows: [{ change_id: "c4" }], confirm_removals: true });
    expect(h["core.excel.undo"]({ changeset_id: id }).undone).toBeGreaterThan(0);
    expect(h["core.excel.changeset.get"]({ changeset_id: id }).changeset.state).toBe("undone");
  });
});
