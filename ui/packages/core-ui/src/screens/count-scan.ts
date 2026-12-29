import type { Item, StockCountLine } from "@sarbast/client-core";

/** Longer than a camera ever loses sight of a code it is still looking at. */
const SAME_CODE_MS = 2000;

/** True once each time a code comes into view; while it stays there, every read only keeps it "in view". */
export function inViewOnce(now: () => number = Date.now): (code: string) => boolean {
  let last = { code: "", at: 0 };
  return (code) => {
    const at = now();
    const held = code === last.code && at - last.at < SAME_CODE_MS;
    last = { code, at };
    return !held;
  };
}

/** The line a code stands for and how many pieces: one for an item's own code, a pack's worth for its pack. */
export function countedByCode(lines: readonly StockCountLine[], goods: ReadonlyMap<string, Item>, code: string) {
  const want = code.toLowerCase();
  for (const line of lines) {
    const item = goods.get(line.item_id);
    if (line.code.toLowerCase() === want || item?.barcode.toLowerCase() === want) return { line, pieces: "1" };
    if (item?.pack?.barcode && item.pack.barcode.toLowerCase() === want) return { line, pieces: item.pack.size };
  }
  return null;
}
