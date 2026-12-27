import { useEffect, useRef } from "react";
import { matchKey } from "./keys";

/** Shared keyboard grid core for line-based entry screens (journal, gold voucher lines). */

export interface GridRow {
  key: number;
}

/** Next free row key. */
export const nextRowKey = (rows: readonly GridRow[]): number => rows.reduce((m, r) => Math.max(m, r.key), 0) + 1;

/** Removing the last two rows blanks the row instead, so an entry never has fewer than `min` rows. */
export function removeRow<T extends GridRow>(
  rows: readonly T[],
  key: number,
  blank: (key: number) => T,
  min = 2,
): { after: T[]; focus: number | null } {
  const at = rows.findIndex((r) => r.key === key);
  if (at < 0) return { after: [...rows], focus: null };
  const after =
    rows.length > min ? rows.filter((r) => r.key !== key) : rows.map((r) => (r.key === key ? blank(key) : r));
  const next = after[Math.min(at, after.length - 1)];
  return { after, focus: next ? next.key : null };
}

/**
 * Ctrl+D on a row: an empty row takes the row above in place; a filled row is copied just below it.
 * `focus` is the key of the row to focus (the copy), or null when nothing changed.
 */
export function copyRow<T extends GridRow>(
  rows: readonly T[],
  key: number,
  isEmpty: (row: T) => boolean,
): { after: T[]; focus: number | null } {
  const at = rows.findIndex((r) => r.key === key);
  const here = rows[at];
  if (!here) return { after: [...rows], focus: null };
  const above = rows[at - 1];
  if (isEmpty(here) && above) {
    return { after: rows.map((r) => (r.key === key ? { ...above, key } : r)), focus: key };
  }
  const copy = nextRowKey(rows);
  return { after: [...rows.slice(0, at + 1), { ...here, key: copy }, ...rows.slice(at + 1)], focus: copy };
}

/** Arrow navigation between rows: the key of the neighbour, clamped at the ends. */
export function stepRow(rows: readonly GridRow[], key: number, delta: 1 | -1): number | null {
  const at = rows.findIndex((r) => r.key === key);
  if (at < 0) return rows[0]?.key ?? null;
  return rows[Math.min(rows.length - 1, Math.max(0, at + delta))]?.key ?? null;
}

interface Options<T extends GridRow> {
  rows: T[];
  setRows: (rows: T[]) => void;
  blank: (key: number) => T;
  isEmpty: (row: T) => boolean;
  /** Row the keys act on (the one holding focus); falls back to the first row. */
  current: number | null;
  /** Cell opened on a new or copied row. */
  firstCell: string;
  /** Minimum rows kept by remove (journal keeps two). Default 2; use 0 for a free list. */
  min?: number;
}

/**
 * Keyboard grid: cells are elements with `data-cell="<key>:<cell>"` inside `gridRef` (an input inside
 * the element is focused, else the element itself). Insert adds, Ctrl+D copies, Ctrl+Del removes,
 * Ctrl+Z undoes the last remove. Attach `onKey` to a keydown listener.
 */
export function useLineGrid<T extends GridRow, E extends HTMLElement = HTMLDivElement>(o: Options<T>) {
  const gridRef = useRef<E>(null);
  const pending = useRef<string | null>(null);
  const removed = useRef<{ before: T[]; after: T[] } | null>(null);

  const focusPending = () => {
    if (!pending.current) return;
    const host = gridRef.current?.querySelector<HTMLElement>(`[data-cell="${pending.current}"]`);
    if (!host) return;
    pending.current = null;
    (
      host.querySelector<HTMLElement>("input") ??
      host.querySelector<HTMLElement>("select, textarea, button") ??
      host
    ).focus();
  };
  // a cell of a new row exists only after the next draw
  useEffect(focusPending);

  const focusCell = (key: number, cell: string = o.firstCell) => {
    pending.current = `${key}:${cell}`;
    focusPending();
  };
  const row = o.rows.find((r) => r.key === o.current) ?? o.rows[0];

  const addRow = (seed?: T) => {
    const key = nextRowKey(o.rows);
    o.setRows([...o.rows, seed ? { ...seed, key } : o.blank(key)]);
    focusCell(key);
  };
  const copyCurrent = () => {
    if (!row) return;
    const { after, focus } = copyRow(o.rows, row.key, o.isEmpty);
    o.setRows(after);
    if (focus !== null) focusCell(focus);
  };
  const removeKey = (key: number) => {
    const { after, focus } = removeRow(o.rows, key, o.blank, o.min ?? 2);
    removed.current = { before: o.rows, after };
    o.setRows(after);
    if (focus !== null) focusCell(focus);
  };
  const canUndo = () => removed.current?.after === o.rows;
  const undo = () => {
    if (removed.current) o.setRows(removed.current.before);
    removed.current = null;
  };

  /** Window-level handler; returns true when the key was a grid key. */
  const onKey = (event: KeyboardEvent): boolean => {
    if (event.defaultPrevented) return false;
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return false;
    const run = (action: () => void) => {
      event.preventDefault();
      action();
      return true;
    };
    if (matchKey(event, "newLine")) return run(() => addRow());
    if (matchKey(event, "copyLine")) return run(copyCurrent);
    if (matchKey(event, "removeLine")) return run(() => row && removeKey(row.key));
    if (event.code === "KeyZ" && (event.ctrlKey || event.metaKey) && canUndo()) return run(undo);
    return false;
  };

  return { gridRef, focusCell, addRow, copyCurrent, removeKey, undo, canUndo, onKey, row };
}
