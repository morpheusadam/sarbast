import { getDevicePref, useDevicePref } from "@sarbast/ui-kit";

/** Document kinds that can carry a standing description (the numbering rules' doc types). */
export const DESCRIBED_DOC_TYPES = [
  "gold_voucher",
  "journal",
  "payment",
  "purchase",
  "receipt",
  "sale",
  "transfer",
] as const;

const prefName = (docType: string) => `doc.description.${docType}`;

/** The description a new document of this kind starts with (empty when none was set on this device). */
export function getDocDescription(docType: string): string {
  return getDevicePref<string>(prefName(docType), "");
}

export function useDocDescription(docType: string): [string, (text: string) => void] {
  return useDevicePref<string>(prefName(docType), "");
}
