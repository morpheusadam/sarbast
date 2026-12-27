import { beforeEach, describe, expect, it } from "vitest";
import { clearListStates, listStateKey, readListState, writeListState } from "./list-state";

const snap = {
  query: "ali",
  facets: {},
  sort: null,
  page: 2,
  columnQueries: {},
  groupBy: "",
  selected: ["a"],
  scroll: 120,
};

describe("list state", () => {
  beforeEach(clearListStates);
  it("keeps a list's state per route", () => {
    writeListState(listStateKey("vouchers", "/a"), snap);
    expect(readListState(listStateKey("vouchers", "/a"))?.page).toBe(2);
    expect(readListState(listStateKey("vouchers", "/b"))).toBeUndefined();
  });
  it("clears everything", () => {
    writeListState("k", snap);
    clearListStates();
    expect(readListState("k")).toBeUndefined();
  });
});
