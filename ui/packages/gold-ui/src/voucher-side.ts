import { decCmp, decIsZero } from "@sarbast/client-core";

export type VoucherSide = "settled" | "owes_us" | "we_owe";

/** Who owes whom for a signed balance: positive means the party owes us, negative means we owe the party. */
export function voucherSide(value: string): VoucherSide {
  if (decIsZero(value)) return "settled";
  return decCmp(value, "0") > 0 ? "owes_us" : "we_owe";
}
