import type { CountryProfile } from "@sarbast/client-core";

const DIAL = { iran: "98", krg: "964", custom: "" };

/** wa.me wants the country code: a local 09.. or 07.. number gets the company's; without one the sender picks the chat. */
export function whatsApp(text: string, phone = "", preset: CountryProfile["preset"] = "custom"): string {
  const digits = phone
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[^\d+]/g, "");
  const dial = DIAL[preset];
  let full = "";
  if (/^(\+|00)/.test(digits)) full = digits.replace(/^(\+|00)/, "");
  else if (dial && digits.startsWith("0")) full = dial + digits.slice(1);
  return `https://wa.me/${full}?text=${encodeURIComponent(text)}`;
}
