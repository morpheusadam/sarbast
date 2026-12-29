/** What looks wrong in a typed price. It only warns: the shop may sell at any price it likes. */
export type PriceWarning = "below_cost" | "zero" | "far";

export function priceWarnings({
  price,
  usual,
  cost,
}: {
  price: bigint;
  /** The item's own price for this kind of invoice, in the invoice's currency. */
  usual: bigint | null;
  /** What the goods cost; only for a sale of stocked goods. */
  cost: bigint | null;
}): PriceWarning[] {
  // nothing asked for the goods is a gift, not a slip
  if (price <= 0n) return [];
  const out: PriceWarning[] = cost !== null && price < cost ? ["below_cost"] : [];
  if (usual === null || usual <= 0n) return out;
  const ratio = Number(price) / Number(usual);
  const power = Math.log10(ratio);
  // within about a fifth of ten, a hundred, a thousand times (or a tenth…): a zero too many or too few
  if (Math.round(power) !== 0 && Math.abs(power - Math.round(power)) < 0.08) out.push("zero");
  else if (ratio >= 3 || ratio <= 1 / 3) out.push("far");
  return out;
}
