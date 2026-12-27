/**
 * Workspace continuity (FAM-16): a list keeps its search, filters, sort, page, selection and scroll
 * position for the whole session, so saving a record and coming back lands where the user left.
 */
export interface ListSnapshot {
  query: string;
  facets: Record<string, string>;
  sort: { id: string; desc: boolean } | null;
  page: number;
  columnQueries: Record<string, string>;
  groupBy: string;
  selected: string[];
  scroll: number;
}

const store = new Map<string, ListSnapshot>();

/** One key per route and list, so the same list on two screens does not share state. */
export function listStateKey(viewKey: string, path: string = globalThis.location?.pathname ?? ""): string {
  return `${path}::${viewKey}`;
}

export function readListState(key: string): ListSnapshot | undefined {
  return store.get(key);
}

export function writeListState(key: string, snapshot: ListSnapshot): void {
  store.set(key, snapshot);
}

/** Forget every saved list (sign-out, company switch). */
export function clearListStates(): void {
  store.clear();
}

/** The nearest ancestor that scrolls, or the page itself. */
export function scrollParent(el: Element | null): Element {
  for (let node = el?.parentElement ?? null; node; node = node.parentElement) {
    const oy = getComputedStyle(node).overflowY;
    if ((oy === "auto" || oy === "scroll") && node.scrollHeight > node.clientHeight) return node;
  }
  return document.scrollingElement ?? document.documentElement;
}
