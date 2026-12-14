import { type DecStr, decDiv, decMul, decSub } from "@sarbast/client-core";

/** Fine weight a lab answer gives (grams x purity per mille) minus the fine weight already booked. */
export function assayChange(grams: DecStr, purity: DecStr, claimedFine: DecStr): string {
  return decSub(decDiv(decMul(grams, purity, 3), "1000", 3), claimedFine);
}
