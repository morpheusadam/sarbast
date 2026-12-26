import type { ExcelChange } from "@sarbast/client-core";
import { describe, expect, it } from "vitest";
import {
  buildRows,
  groupChanges,
  initialReview,
  needsRemovalConfirm,
  selectedRemovals,
  setChoice,
  splitCode,
  takesExcel,
  toggle,
} from "./excel-import-logic";
const mk = (id: string, kind: ExcelChange["kind"], selected: boolean, keys: string[] = []): ExcelChange => ({
  id,
  kind,
  row_no: 1,
  record_id: id,
  label: id,
  base_ver: 1,
  app_ver: 1,
  selected,
  messages: [],
  fields: keys.map((key) => ({
    key,
    label: key,
    class: kind === "conflict" ? "conflict" : "excel_only",
    base: "a",
    app: "b",
    excel: "c",
  })),
});
const changes = [
  mk("u", "update", true),
  mk("c", "conflict", false, ["phone", "city"]),
  mk("r", "remove", true),
  mk("s", "restore", false),
  mk("x", "invalid", false),
];
describe("excel import review logic", () => {
  it("groups by kind in screen order and skips empty groups", () => {
    expect(groupChanges(changes).map((g) => g.kind)).toEqual(["update", "conflict", "remove", "restore", "invalid"]);
  });
  it("starts from the server selection and keeps the app value on conflicts", () => {
    const s = initialReview(changes);
    expect([...s.selected].sort()).toEqual(["r", "u"]);
    expect(s.choices.c).toEqual({ phone: "app", city: "app" });
    expect(takesExcel(changes[1] as ExcelChange, s.choices)).toBe(false);
  });
  it("builds rows: conflicts carry per-field choices, invalid rows never go", () => {
    let s = initialReview(changes);
    s = {
      selected: toggle(toggle(s.selected, "c", true), "x", true),
      choices: setChoice(s.choices, "c", "phone", "excel"),
    };
    expect(takesExcel(changes[1] as ExcelChange, s.choices)).toBe(true);
    expect(buildRows(changes, s)).toEqual([
      { change_id: "u" },
      { change_id: "c", fields: { phone: "excel", city: "app" } },
      { change_id: "r" },
    ]);
  });
  it("asks for confirmation only when a mass removal has a selected removal", () => {
    const s = initialReview(changes);
    expect(selectedRemovals(changes, s)).toBe(1);
    expect(needsRemovalConfirm({ mass_removal: true }, changes, s)).toBe(true);
    expect(needsRemovalConfirm({ mass_removal: false }, changes, s)).toBe(false);
    expect(
      needsRemovalConfirm({ mass_removal: true }, changes, { ...s, selected: toggle(s.selected, "r", false) }),
    ).toBe(false);
  });
  it("splits codes", () => {
    expect(splitCode("mass_removal:12")).toEqual({ code: "mass_removal", arg: "12" });
    expect(splitCode("already_applied_file")).toEqual({ code: "already_applied_file", arg: "" });
    expect(splitCode("rejected:a:b")).toEqual({ code: "rejected", arg: "a:b" });
  });
});
