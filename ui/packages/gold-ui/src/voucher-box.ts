/** The company's own defaults for a money line: its named cash box, then a box in its document currency. */
export interface BoxChoice {
  id: string;
  name: string;
  kind?: string;
  balance: { unit: string };
}

export interface CompanyDefaults {
  default_cash_box?: string;
  default_doc_currency?: string;
}

/**
 * The box a money line starts on, or "" when the company set no default.
 * `offered` limits the choice to the boxes the picker shows; a default that is
 * not offered is skipped rather than shown as an empty pick.
 */
export function defaultBoxId(
  accounts: readonly BoxChoice[],
  company: CompanyDefaults | undefined,
  offered: (a: BoxChoice) => boolean = () => true,
): string {
  const list = accounts.filter(offered);
  const name = company?.default_cash_box?.trim().toLowerCase();
  const named = name ? list.find((a) => a.name.trim().toLowerCase() === name) : undefined;
  if (named) return named.id;
  const cur = company?.default_doc_currency?.trim();
  const inCur = cur ? list.find((a) => (a.kind ?? "cash") === "cash" && a.balance.unit === cur) : undefined;
  return inCur?.id ?? "";
}

/** The currency a foreign-priced line starts in: the company's document currency when it is not the base unit. */
export function defaultDocUnit(
  company: CompanyDefaults | undefined,
  baseUnit: string,
  choices: readonly string[],
): string {
  const cur = company?.default_doc_currency?.trim();
  return cur && cur !== baseUnit && choices.includes(cur) ? cur : "";
}
