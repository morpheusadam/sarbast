import type { GoldTag } from "@sarbast/client-gold";
import type { MenuNode } from "@sarbast/sdk";
import { describe, expect, it } from "vitest";
import { goldMenu } from "./profile/menu";
import { isListView, TAG_VIEWS, tagsForView, tagViewOf } from "./tag-views";

const tag = (over: Partial<GoldTag>) =>
  ({ status: "in_stock", rfid: null, base_code: null, ...over }) as unknown as GoldTag;

function leaves(nodes: readonly MenuNode[]): MenuNode[] {
  return nodes.flatMap((n) => (n.children ? leaves(n.children) : [n]));
}

describe("tagViewOf", () => {
  it("accepts known views and rejects anything else", () => {
    expect(tagViewOf("rfid-link")).toBe("rfid-link");
    expect(tagViewOf("nope")).toBeNull();
    expect(tagViewOf(undefined)).toBeNull();
    expect(tagViewOf(3)).toBeNull();
  });
});

describe("tagsForView", () => {
  const rows = [
    tag({ tag: "A", rfid: "E2", base_code: "B1" } as Partial<GoldTag>),
    tag({ tag: "B", status: "sold" } as Partial<GoldTag>),
    tag({ tag: "C" } as Partial<GoldTag>),
  ];
  it("narrows by chip, base code and stock", () => {
    expect(tagsForView(rows, "rfid-display")).toHaveLength(1);
    expect(tagsForView(rows, "base-code")).toHaveLength(1);
    expect(tagsForView(rows, "show-price")).toHaveLength(2);
  });
  it("marks only the list views", () => {
    expect(isListView("base-code")).toBe(true);
    expect(isListView("rfid-link")).toBe(false);
    expect(isListView(null)).toBe(false);
  });
});

describe("gold menu deep links", () => {
  const all = leaves(goldMenu).filter((n) => n.target?.kind === "route");
  it("every tags leaf names a valid view (or is the plain list / register page)", () => {
    for (const n of all) {
      const t = n.target as { path: string; search?: Record<string, string> };
      if (t.path !== "/gold/tags") continue;
      if (n.id === "tags-list") expect(t.search).toBeUndefined();
      else expect(TAG_VIEWS as readonly string[]).toContain(t.search?.view);
    }
  });
  it("no two leaves share a path and search", () => {
    const seen = new Map<string, string>();
    for (const n of all) {
      const t = n.target as { path: string; search?: Record<string, string> };
      const key = `${t.path}?${JSON.stringify(t.search ?? {})}`;
      if (t.path !== "/gold/tags" && t.path !== "/settings/lists") continue;
      expect(seen.get(key), `${n.id} duplicates ${seen.get(key)}`).toBeUndefined();
      seen.set(key, n.id);
    }
  });
});
