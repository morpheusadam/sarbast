import type { GoldTag } from "@sarbast/client-gold";
import { foldText } from "@sarbast/ui-kit";

/** Tahesab TETIKET_SANAD "جستجوي": what a typed or scanned code is matched against. */
// the barcode printed on a label is the work id, so both Tahesab choices are one here ("tag")
export const TAG_SEARCH_BY = ["tag", "base_code", "sale_code", "rfid"] as const;
export type TagSearchBy = (typeof TAG_SEARCH_BY)[number];

/** The piece a code points to, looked up in the field chosen; `undefined` when none matches. */
export function findTagBy(tags: readonly GoldTag[], code: string, by: TagSearchBy): GoldTag | undefined {
  const wanted = foldText(code);
  if (!wanted) return undefined;
  switch (by) {
    case "tag":
      return tags.find((x) => foldText(x.tag) === wanted);
    case "rfid":
      return tags.find((x) => x.rfid && foldText(x.rfid) === wanted);
    case "base_code":
      return tags.find((x) => x.base_code && foldText(x.base_code) === wanted);
    case "sale_code":
      return tags.find((x) => x.sale_code && foldText(x.sale_code) === wanted);
  }
}

/** Pieces whose work id lies in the range (inclusive), compared as text of equal width then alphabetically. */
export function tagsInRange(tags: readonly GoldTag[], from: string, to: string): GoldTag[] {
  const lo = foldText(from);
  const hi = foldText(to);
  const cmp = (a: string, b: string) => (a.length === b.length ? (a < b ? -1 : a > b ? 1 : 0) : a.length - b.length);
  return tags.filter((x) => {
    const code = foldText(x.tag);
    return (!lo || cmp(code, lo) >= 0) && (!hi || cmp(code, hi) <= 0);
  });
}
