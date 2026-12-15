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
