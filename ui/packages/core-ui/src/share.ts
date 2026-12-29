import type { Money } from "@sarbast/client-core";

/** Links that open another app with a ready text. Nothing is sent: the shop owner presses send there. */

const digitsOf = (phone: string) =>
  phone
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[^\d+]/g, "");

/** WhatsApp needs the country code; a local number is left out so the user picks the chat there. */
const international = (phone: string) => {
  const d = digitsOf(phone);
  if (d.startsWith("+")) return d.slice(1);
  return d.startsWith("00") ? d.slice(2) : "";
};

export function shareLinks(phone: string, text: string): { whatsapp: string; telegram: string; sms: string } {
  const body = encodeURIComponent(text);
  return {
    whatsapp: `https://wa.me/${international(phone)}?text=${body}`,
    telegram: `https://t.me/share/url?url=${body}`,
    // "?&body=" is read by both Android and iOS
    sms: `sms:${digitsOf(phone)}?&body=${body}`,
  };
}

/**
 * What a statement message says. A past period of a one-currency account states its closing on that
 * day; otherwise every currency still open, as of today, so none is left out.
 */
export function shareBalances(
  open: readonly Money[],
  closing: Money,
  currencies: number,
  to: string,
  today: string,
): { date: string; cells: Money[] } {
  const past = to !== "" && to < today && currencies <= 1;
  return { date: past ? to : today, cells: (past ? [closing] : open).filter((m) => m.minor !== "0") };
}
