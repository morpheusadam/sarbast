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
