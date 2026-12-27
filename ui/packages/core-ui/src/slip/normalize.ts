/** Persian/Arabic digits to ASCII, Arabic letter variants to Persian, invisible direction marks removed. */
const DIGITS: Record<string, string> = {};
for (let i = 0; i < 10; i++) {
  DIGITS[String.fromCharCode(0x06f0 + i)] = String(i);
  DIGITS[String.fromCharCode(0x0660 + i)] = String(i);
}

export function normalizeSlipText(text: string): string {
  return (
    text
      .replace(/[۰-۹٠-٩]/g, (c) => DIGITS[c] ?? c)
      .replace(/ي/g, "ی")
      .replace(/ك/g, "ک")
      .replace(/٬/g, ",")
      .replace(/٫/g, ".")
      .replace(/‌/g, " ")
      // eslint-disable-next-line no-irregular-whitespace -- NBSP is intentionally normalised
      .replace(/[‎‏‪-‮⁦-⁩ ]/g, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\r/g, "")
      .trim()
  );
}
