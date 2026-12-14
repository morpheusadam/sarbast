import { decIsZero } from "@sarbast/client-core";

/** The voucher's stock hint for one karat: the tagged pieces, and the loose gold held outside tags (exam row 84). */
export function karatStockHint<K extends number>(
  rows: { karat: K; weight: string; pieces: number }[],
  karat: K,
  bulk21: string | undefined,
): { tagged: { weight: string; pieces: number } | undefined; loose: string | undefined } {
  const row = rows.find((r) => r.karat === karat);
  return {
    tagged: row ? { weight: row.weight, pieces: row.pieces } : undefined,
    loose: bulk21 && !decIsZero(bulk21) ? bulk21 : undefined,
  };
}
