import type { GoldTag } from "@sarbast/client-gold";

/**
 * The views of the tag screen a menu leaf can open (`/gold/tags?view=<id>`): each one opens one of the
 * screen's own tools, or narrows the list, so every tag-menu entry shows its own result.
 */
export const TAG_VIEWS = [
  "rfid-settings",
  "rfid-link",
  "rfid-display",
  "quick-search",
  "show-price",
  "register-fast",
  "internal-doc",
  "control",
  "print-fast",
  "base-code",
  "multi-pricing",
  "group-manager",
  "wages",
  "wage-formula",
] as const;

export type TagView = (typeof TAG_VIEWS)[number];

/** The view a URL value names, or null (the plain tag list) for a missing or unknown one. */
export function tagViewOf(raw: unknown): TagView | null {
  return typeof raw === "string" && (TAG_VIEWS as readonly string[]).includes(raw) ? (raw as TagView) : null;
}

/** Views that narrow the list instead of opening a tool. */
export const LIST_VIEWS = ["rfid-display", "show-price", "base-code"] as const;
export type ListView = (typeof LIST_VIEWS)[number];

export function isListView(view: TagView | null): view is ListView {
  return view !== null && (LIST_VIEWS as readonly string[]).includes(view);
}

/** The rows a list view keeps. */
export function tagsForView(rows: readonly GoldTag[], view: ListView): GoldTag[] {
  switch (view) {
    case "rfid-display":
      return rows.filter((x) => !!x.rfid);
    case "base-code":
      return rows.filter((x) => !!x.base_code);
    case "show-price":
      return rows.filter((x) => x.status === "in_stock");
  }
}
