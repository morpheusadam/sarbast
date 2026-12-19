import type { VoucherDraft, VoucherKind } from "@sarbast/client-gold";

/** What the «list of temporary documents» form narrows by (Tahesab TSANAD_MOVAGHAT). Empty text = no limit. */
export interface DraftFilter {
  /** Party name; empty means every customer. */
  party: string;
  /** One voucher kind; empty means every document. */
  kind: "" | VoucherKind;
  /** ISO dates, each used only when its own switch is on. */
  from: string;
  fromOn: boolean;
  to: string;
  toOn: boolean;
}

export const EMPTY_FILTER: DraftFilter = { party: "", kind: "", from: "", fromOn: false, to: "", toOn: false };

export function filterDrafts(rows: readonly VoucherDraft[], f: DraftFilter): VoucherDraft[] {
  return rows.filter(
    (d) =>
      (f.party === "" || (d.party ?? "") === f.party) &&
      (f.kind === "" || d.kinds.includes(f.kind)) &&
      (!f.fromOn || f.from === "" || d.date >= f.from) &&
      (!f.toOn || f.to === "" || d.date <= f.to),
  );
}

/** The drafts whose note or party holds the typed code (barcode scanners type it and press Enter). */
export function matchCode(rows: readonly VoucherDraft[], code: string): VoucherDraft[] {
  const q = code.trim().toLowerCase();
  if (q === "") return [...rows];
  return rows.filter((d) => `${d.note ?? ""} ${d.party ?? ""} ${d.id}`.toLowerCase().includes(q));
}

/** Distinct party names of the drafts, sorted, for the account picker. */
export function draftParties(rows: readonly VoucherDraft[]): string[] {
  return [...new Set(rows.map((d) => d.party).filter((p): p is string => !!p))].sort((a, b) => a.localeCompare(b));
}

/** Net money effect of a draft on the party (sum of its signed line amounts; positive = they owe more). */
export function draftNet(d: VoucherDraft): bigint {
  return (d.amounts ?? []).reduce((sum, a) => sum + BigInt(a), 0n);
}

/** Net money effect of a list of drafts. */
export function draftsNet(rows: readonly VoucherDraft[]): bigint {
  return rows.reduce((sum, d) => sum + draftNet(d), 0n);
}

/** One line of a draft shown on its own row («نمایش به تفکیک»). */
export interface DraftLineRow extends VoucherDraft {
  /** Unique row key: draft id plus the line index. */
  rowKey: string;
  /** Index of the line inside its draft. */
  line: number;
}

/** Splits every draft into one row per kept line, each row carrying only that line's kind and amount. */
export function breakdownRows(rows: readonly VoucherDraft[]): DraftLineRow[] {
  return rows.flatMap(
    (d) =>
      d.kinds.map((kind, line) => ({
        ...d,
        kinds: [kind],
        amounts: d.amounts?.[line] === undefined ? undefined : [d.amounts[line] as string],
        rowKey: `${d.id}#${line}`,
        line,
      })) as DraftLineRow[],
  );
}

/** The distinct draft ids of a selection (a breakdown selection can hold several lines of one draft). */
export function pickedIds(rows: readonly VoucherDraft[]): string[] {
  return [...new Set(rows.map((d) => d.id))];
}

/** Which function key runs which action on the selected drafts (Tahesab: F7 delete, F8 print, F9 complete). */
export type DraftKeyAction = "discard" | "print" | "post";
export function draftKeyAction(key: string): DraftKeyAction | null {
  return key === "F7" ? "discard" : key === "F8" ? "print" : key === "F9" ? "post" : null;
}
