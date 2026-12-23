import { useMemo, useSyncExternalStore } from "react";

/** Width of a dashboard card on the 12-column grid: small 1/3, medium 1/2, large 2/3, full. */
export type DashWidth = "s" | "m" | "l" | "full";

export const DASH_WIDTHS: readonly DashWidth[] = ["s", "m", "l", "full"];

export interface DashDef {
  id: string;
  width: DashWidth;
}

export interface DashLayout {
  /** Every known id, in display order (hidden ones keep their place). */
  order: string[];
  widths: Record<string, DashWidth>;
  hidden: string[];
}

export const LAYOUT_KEY = "sarbast.home.layout";

const isWidth = (v: unknown): v is DashWidth => typeof v === "string" && (DASH_WIDTHS as readonly string[]).includes(v);

export function defaultLayout(defs: readonly DashDef[]): DashLayout {
  return {
    order: defs.map((d) => d.id),
    widths: Object.fromEntries(defs.map((d) => [d.id, d.width])),
    hidden: [],
  };
}

/** Keep only known ids, append new widgets with their default width, repair bad widths. */
export function normalizeLayout(raw: unknown, defs: readonly DashDef[]): DashLayout {
  const base = defaultLayout(defs);
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;
  const known = new Set(base.order);
  const order: string[] = [];
  if (Array.isArray(r.order)) {
    for (const id of r.order) if (typeof id === "string" && known.has(id) && !order.includes(id)) order.push(id);
  }
  for (const id of base.order) if (!order.includes(id)) order.push(id);
  const widths = { ...base.widths };
  if (r.widths && typeof r.widths === "object") {
    for (const [id, w] of Object.entries(r.widths as Record<string, unknown>)) {
      if (known.has(id) && isWidth(w)) widths[id] = w;
    }
  }
  const hidden = Array.isArray(r.hidden)
    ? [...new Set(r.hidden.filter((id): id is string => typeof id === "string" && known.has(id)))]
    : [];
  return { order, widths, hidden };
}

export function moveItem(layout: DashLayout, activeId: string, overId: string): DashLayout {
  const from = layout.order.indexOf(activeId);
  const to = layout.order.indexOf(overId);
  if (from < 0 || to < 0 || from === to) return layout;
  const order = [...layout.order];
  order.splice(from, 1);
  order.splice(to, 0, activeId);
  return { ...layout, order };
}

export function setWidth(layout: DashLayout, id: string, width: DashWidth): DashLayout {
  if (!layout.order.includes(id) || layout.widths[id] === width) return layout;
  return { ...layout, widths: { ...layout.widths, [id]: width } };
}

export function hideItem(layout: DashLayout, id: string): DashLayout {
  if (!layout.order.includes(id) || layout.hidden.includes(id)) return layout;
  return { ...layout, hidden: [...layout.hidden, id] };
}

export function showItem(layout: DashLayout, id: string): DashLayout {
  if (!layout.hidden.includes(id)) return layout;
  return { ...layout, hidden: layout.hidden.filter((x) => x !== id) };
}

export function resetLayout(defs: readonly DashDef[]): DashLayout {
  return defaultLayout(defs);
}

export function parseLayout(text: string | null, defs: readonly DashDef[]): DashLayout {
  if (!text) return defaultLayout(defs);
  try {
    return normalizeLayout(JSON.parse(text), defs);
  } catch {
    return defaultLayout(defs);
  }
}

/* ---- storage (one string, observed by every component on the page) ---- */

const listeners = new Set<() => void>();

function readRaw(): string {
  try {
    return localStorage.getItem(LAYOUT_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeRaw(text: string | null) {
  try {
    if (text === null) localStorage.removeItem(LAYOUT_KEY);
    else localStorage.setItem(LAYOUT_KEY, text);
  } catch {
    /* storage unavailable: the layout lasts until reload only */
  }
  for (const f of listeners) f();
}

function subscribe(f: () => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

/** Bring the default home layout back (every widget shown, default order and widths). */
export function resetHomeLayout() {
  writeRaw(null);
}

/** The home layout of this device plus the actions that change it. */
export function useDashLayout(defs: readonly DashDef[]) {
  const raw = useSyncExternalStore(subscribe, readRaw, () => "");
  // defs are rebuilt every render; their identity is only the ids and widths.
  const key = defs.map((d) => `${d.id}:${d.width}`).join("|");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const layout = useMemo(() => parseLayout(raw, defs), [raw, key]);
  const apply = (next: DashLayout) => writeRaw(next === layout ? raw : JSON.stringify(next));
  return {
    layout,
    move: (a: string, o: string) => apply(moveItem(layout, a, o)),
    resize: (id: string, w: DashWidth) => apply(setWidth(layout, id, w)),
    hide: (id: string) => apply(hideItem(layout, id)),
    show: (id: string) => apply(showItem(layout, id)),
    reset: () => writeRaw(null),
  };
}
