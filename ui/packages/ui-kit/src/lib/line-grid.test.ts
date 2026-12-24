import { describe, expect, it } from "vitest";
import { copyRow, nextRowKey, removeRow, stepRow } from "./line-grid";

type R = { key: number; v: string };
const blank = (key: number): R => ({ key, v: "" });
const rows: R[] = [
  { key: 1, v: "a" },
  { key: 2, v: "b" },
  { key: 4, v: "c" },
];

describe("line grid helpers", () => {
  it("next key is max + 1", () => {
    expect(nextRowKey(rows)).toBe(5);
    expect(nextRowKey([])).toBe(1);
  });
  it("remove drops the row and focuses the one that took its place", () => {
    const r = removeRow(rows, 2, blank);
    expect(r.after.map((x) => x.key)).toEqual([1, 4]);
    expect(r.focus).toBe(4);
    expect(removeRow(rows, 4, blank).focus).toBe(2);
  });
  it("remove at the minimum blanks the row instead", () => {
    const two = rows.slice(0, 2);
    const r = removeRow(two, 1, blank);
    expect(r.after).toEqual([{ key: 1, v: "" }, two[1]]);
    expect(removeRow(two, 1, blank, 0).after).toHaveLength(1);
  });
  it("copy duplicates a filled row below it", () => {
    const r = copyRow(rows, 2, (x) => !x.v);
    expect(r.after.map((x) => x.v)).toEqual(["a", "b", "b", "c"]);
    expect(r.focus).toBe(5);
  });
  it("copy on an empty row takes the row above in place", () => {
    const withEmpty: R[] = [...rows, { key: 5, v: "" }];
    const r = copyRow(withEmpty, 5, (x) => !x.v);
    expect(r.after[3]).toEqual({ key: 5, v: "c" });
    expect(r.focus).toBe(5);
  });
  it("arrow step clamps at the ends", () => {
    expect(stepRow(rows, 1, -1)).toBe(1);
    expect(stepRow(rows, 1, 1)).toBe(2);
    expect(stepRow(rows, 4, 1)).toBe(4);
    expect(stepRow([], 1, 1)).toBeNull();
  });
});
