import { foldText as baseFold } from "@sotun/kit";

/** Arabic hamza/madda carriers and the final-form variants folded to their plain letter. */
const HAMZA: Record<string, string> = { أ: "ا", إ: "ا", آ: "ا", ٱ: "ا", ؤ: "و", ئ: "ی", ة: "ه" };

/** Fold for matching: ی/ي/ى, ک/ك, digits, diacritics (shared kit) plus hamza and ة, case-insensitive. */
export function foldText(text: string): string {
  return baseFold(text.replace(/[أإآٱؤئة]/g, (c) => HAMZA[c] ?? c));
}

/** Every word of `query` occurs somewhere in `text` (partial words), after folding both. */
export function matchesText(text: string, query: string): boolean {
  const hay = foldText(text);
  return foldText(query)
    .split(" ")
    .every((word) => hay.includes(word));
}

/** 0 = the text starts with the query, 1 = a word starts with it, 2 = it occurs inside a word. */
export function matchRank(text: string, query: string): number {
  const hay = foldText(text);
  const words = foldText(query).split(" ").filter(Boolean);
  if (words.length === 0) return 0;
  if (hay.startsWith(words[0] as string)) return 0;
  return words.every((w) => hay.split(" ").some((h) => h.startsWith(w))) ? 1 : 2;
}
