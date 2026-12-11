import type { GoldTag } from "@sarbast/client-gold";
import { foldText } from "@sarbast/ui-kit";

/** The piece whose code or RFID chip is exactly what was scanned or typed (any digit script). */
export function findTag(tags: readonly GoldTag[], code: string): GoldTag | undefined {
  const wanted = foldText(code);
  if (!wanted) return undefined;
  return tags.find((x) => foldText(x.tag) === wanted) ?? tags.find((x) => x.rfid && foldText(x.rfid) === wanted);
}
