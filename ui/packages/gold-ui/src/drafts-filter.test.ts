import type { VoucherDraft } from "@sarbast/client-gold";
import { describe, expect, it } from "vitest";
import {
  breakdownRows,
  draftKeyAction,
  draftNet,
  draftParties,
  draftsNet,
  EMPTY_FILTER,
  filterDrafts,
  matchCode,
  pickedIds,
} from "./drafts-filter";

const d = (
  id: string,
  date: string,
  party: string | null,
  kinds: VoucherDraft["kinds"],
  note: string | null,
): VoucherDraft => ({ id, date, party_id: null, party, kinds, note }) as VoucherDraft;
const rows = [
  d("a1", "2026-01-05", "Ali", ["sell"], "ring 22k"),
  d("a2", "2026-02-10", "Ali", ["gold_in"], null),
  d("b1", "2026-03-01", "Bita", ["buy", "money_out"], "tag 777"),
];

describe("filterDrafts", () => {
  it("keeps everything with the empty filter", () => {
    expect(filterDrafts(rows, EMPTY_FILTER)).toHaveLength(3);
  });
  it("narrows by party, kind and date range; a range bound counts only when switched on", () => {
    expect(filterDrafts(rows, { ...EMPTY_FILTER, party: "Ali" }).map((r) => r.id)).toEqual(["a1", "a2"]);
    expect(filterDrafts(rows, { ...EMPTY_FILTER, kind: "money_out" }).map((r) => r.id)).toEqual(["b1"]);
    expect(filterDrafts(rows, { ...EMPTY_FILTER, from: "2026-02-01", fromOn: true }).map((r) => r.id)).toEqual([
      "a2",
      "b1",
    ]);
    expect(filterDrafts(rows, { ...EMPTY_FILTER, to: "2026-02-01", toOn: true }).map((r) => r.id)).toEqual(["a1"]);
    expect(filterDrafts(rows, { ...EMPTY_FILTER, from: "2026-02-01" })).toHaveLength(3);
  });
});

describe("matchCode and draftParties", () => {
  it("finds a typed code in the note, ignoring case", () => {
    expect(matchCode(rows, "TAG 777").map((r) => r.id)).toEqual(["b1"]);
    expect(matchCode(rows, "nothing")).toEqual([]);
    expect(matchCode(rows, "  ")).toHaveLength(3);
  });
  it("lists each party once", () => {
    expect(draftParties(rows)).toEqual(["Ali", "Bita"]);
  });
});

describe("draft amounts, breakdown and function keys", () => {
  const withAmounts = (id: string, kinds: VoucherDraft["kinds"], amounts: string[]) =>
    ({ id, date: "2026-01-05", party_id: null, party: "Ali", kinds, amounts, note: null }) as VoucherDraft;
  const a = withAmounts("a", ["sell", "money_in"], ["1000", "-400"]);
  const b = withAmounts("b", ["buy"], ["-250"]);

  it("nets the signed line amounts of one draft and of a list", () => {
    expect(draftNet(a)).toBe(600n);
    expect(draftsNet([a, b])).toBe(350n);
  });
  it("treats a draft without amounts as zero", () => {
    expect(draftNet(d("x", "2026-01-01", null, ["note"], null))).toBe(0n);
  });
  it("splits drafts into one row per line with unique keys", () => {
    const out = breakdownRows([a, b]);
    expect(out.map((r) => r.rowKey)).toEqual(["a#0", "a#1", "b#0"]);
    expect(out.map((r) => r.kinds)).toEqual([["sell"], ["money_in"], ["buy"]]);
    expect(out.map((r) => draftNet(r))).toEqual([1000n, -400n, -250n]);
  });
  it("finds the distinct draft ids of a breakdown selection", () => {
    expect(pickedIds(breakdownRows([a, b]))).toEqual(["a", "b"]);
  });
  it("maps F7, F8 and F9 to discard, print and post", () => {
    expect(draftKeyAction("F7")).toBe("discard");
    expect(draftKeyAction("F8")).toBe("print");
    expect(draftKeyAction("F9")).toBe("post");
    expect(draftKeyAction("F6")).toBeNull();
  });
});
