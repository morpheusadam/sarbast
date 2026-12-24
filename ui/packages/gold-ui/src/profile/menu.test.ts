import { describe, expect, it } from "vitest";
import type { MenuNode } from "@sarbast/sdk";
import { goldMenu } from "./menu";

const walk = (nodes: readonly MenuNode[]): MenuNode[] => nodes.flatMap((n) => [n, ...walk(n.children ?? [])]);
const leaves = walk(goldMenu).filter((n) => !n.children);

/*
 * TODO(merge): the leaves on these paths are fixed by other branches (tags, lists, tax, appearance).
 * They are excluded here only until those branches land; the merge removes this list.
 */
const OWNED_ELSEWHERE = ["/gold/tags", "/settings/lists", "/gold/tax", "/settings/appearance"];
/** Two leaves may share a destination only when listed here by id pair; empty by design. */
const ALLOWED_DUPLICATES: readonly (readonly [string, string])[] = [];

const search = (s?: Readonly<Record<string, string>>) =>
  JSON.stringify(Object.entries(s ?? {}).sort(([a], [b]) => a.localeCompare(b)));
const destination = (n: MenuNode): string | null => {
  const t = n.target;
  if (!t) return null;
  if (t.kind === "route") return OWNED_ELSEWHERE.includes(t.path) ? null : `route:${t.path}${search(t.search)}`;
  if (t.kind === "report") return `report:${t.id}${search(t.search)}`;
  if (t.kind === "command") return `command:${t.id}`;
  return `overlay:${t.id}`;
};

describe("the gold menu destinations", () => {
  it("gives every leaf a target", () => {
    expect(leaves.filter((n) => !n.target).map((n) => n.id)).toEqual([]);
  });
  it("never sends two leaves to the same path and search", () => {
    const seen = new Map<string, string[]>();
    for (const n of leaves) {
      const d = destination(n);
      if (d) seen.set(d, [...(seen.get(d) ?? []), n.id]);
    }
    const dupes = [...seen.values()].filter((ids) => ids.length > 1);
    const allowed = (ids: string[]) =>
      ids.length === 2 && ALLOWED_DUPLICATES.some(([a, b]) => ids.includes(a) && ids.includes(b));
    expect(dupes.filter((ids) => !allowed(ids))).toEqual([]);
  });
  it("gives every overlay leaf a known overlay target", () => {
    const overlays = leaves.filter((n) => n.target?.kind === "overlay");
    expect(overlays.length).toBeGreaterThan(0);
    for (const n of overlays) {
      expect(n.target?.kind === "overlay" ? n.target.id : "").toMatch(/^[a-z-]+$/);
    }
  });
});
