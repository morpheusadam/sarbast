import type { VoucherDraft } from "@sarbast/client-gold";
import { describe, expect, it } from "vitest";
import { draftParties, EMPTY_FILTER, filterDrafts, matchCode } from "./drafts-filter";

const d = (id: string, date: string, party: string | null, kinds: VoucherDraft["kinds"], note: string | null): VoucherDraft =>
  ({ id, date, party_id: null, party, kinds, note }) as VoucherDraft;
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
    expect(filterDrafts(rows, { ...EMPTY_FILTER, from: "2026-02-01", fromOn: true }).map((r) => r.id)).toEqual(["a2", "b1"]);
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
