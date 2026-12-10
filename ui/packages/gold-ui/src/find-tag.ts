import type { GoldTag } from "@sarbast/client-gold";
import { foldText } from "@sarbast/ui-kit";

/** The piece whose code is exactly what was scanned or typed (any digit script). */
export function findTag(tags: readonly GoldTag[], code: string): GoldTag | undefined {
  const wanted = foldText(code);
  return wanted ? tags.find((x) => foldText(x.tag) === wanted) : undefined;
}
