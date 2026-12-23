import { beforeEach, describe, expect, it } from "vitest";
import {
  type DashDef,
  defaultLayout,
  hideItem,
  LAYOUT_KEY,
  moveItem,
  normalizeLayout,
  parseLayout,
  resetLayout,
  setWidth,
  showItem,
} from "./layout";

const DEFS: DashDef[] = [
  { id: "a", width: "l" },
  { id: "b", width: "s" },
  { id: "c", width: "full" },
];

beforeEach(() => window.localStorage.removeItem(LAYOUT_KEY));

describe("dashboard layout", () => {
  it("default layout follows the definitions", () => {
    expect(defaultLayout(DEFS)).toEqual({ order: ["a", "b", "c"], widths: { a: "l", b: "s", c: "full" }, hidden: [] });
  });

  it("moves an item to the place of another", () => {
    const l = defaultLayout(DEFS);
    expect(moveItem(l, "a", "c").order).toEqual(["b", "c", "a"]);
    expect(moveItem(l, "c", "a").order).toEqual(["c", "a", "b"]);
    expect(moveItem(l, "a", "a")).toBe(l);
    expect(moveItem(l, "a", "zzz")).toBe(l);
  });

  it("changes a width", () => {
    const l = setWidth(defaultLayout(DEFS), "b", "m");
    expect(l.widths.b).toBe("m");
    expect(setWidth(l, "nope", "m")).toBe(l);
  });

  it("hides and shows without losing the place", () => {
    const hidden = hideItem(defaultLayout(DEFS), "b");
    expect(hidden.hidden).toEqual(["b"]);
    expect(hidden.order).toEqual(["a", "b", "c"]);
    expect(hideItem(hidden, "b")).toBe(hidden);
    expect(showItem(hidden, "b").hidden).toEqual([]);
  });

  it("reset gives the default layout", () => {
    expect(resetLayout(DEFS)).toEqual(defaultLayout(DEFS));
  });

  it("drops unknown ids, appends new widgets and repairs bad values", () => {
    const l = normalizeLayout(
      { order: ["c", "gone", "a", "a"], widths: { a: "m", c: "huge", gone: "s" }, hidden: ["b", "gone", 3] },
      DEFS,
    );
    expect(l.order).toEqual(["c", "a", "b"]);
    expect(l.widths).toEqual({ a: "m", b: "s", c: "full" });
    expect(l.hidden).toEqual(["b"]);
  });

  it("falls back to the default on garbage storage", () => {
    expect(parseLayout("{not json", DEFS)).toEqual(defaultLayout(DEFS));
    expect(parseLayout(null, DEFS)).toEqual(defaultLayout(DEFS));
    expect(parseLayout("42", DEFS)).toEqual(defaultLayout(DEFS));
    expect(parseLayout(JSON.stringify({ order: ["b"] }), DEFS).order).toEqual(["b", "a", "c"]);
  });
});
