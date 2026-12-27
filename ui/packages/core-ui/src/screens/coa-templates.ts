import type { CoaTemplate, CoaTemplateRow } from "@sarbast/sdk";

/** Starter charts of accounts of the core editions (the gold chart lives in gold-ui). Names are message keys. */
const general: readonly CoaTemplateRow[] = [
  { code: "1000", nameKey: "core.coa.assets", type: "asset", group: true },
  { code: "1100", nameKey: "core.coa.cash", type: "asset", parent: "1000" },
  { code: "1200", nameKey: "core.coa.bank", type: "asset", parent: "1000" },
  { code: "1300", nameKey: "core.coa.receivables", type: "asset", parent: "1000" },
  { code: "1400", nameKey: "core.coa.stock", type: "asset", parent: "1000" },
  { code: "2000", nameKey: "core.coa.liabilities", type: "liability", group: true },
  { code: "2100", nameKey: "core.coa.payables", type: "liability", parent: "2000" },
  { code: "2200", nameKey: "core.coa.tax", type: "liability", parent: "2000" },
  { code: "3000", nameKey: "core.coa.equity", type: "equity", group: true },
  { code: "3100", nameKey: "core.coa.capital", type: "equity", parent: "3000" },
  { code: "4000", nameKey: "core.coa.income", type: "income", group: true },
  { code: "4100", nameKey: "core.coa.sales", type: "income", parent: "4000" },
  { code: "5000", nameKey: "core.coa.expenses", type: "expense", group: true },
  { code: "5100", nameKey: "core.coa.purchases", type: "expense", parent: "5000" },
  { code: "5200", nameKey: "core.coa.rent", type: "expense", parent: "5000" },
  { code: "5300", nameKey: "core.coa.salaries", type: "expense", parent: "5000" },
  { code: "5400", nameKey: "core.coa.utilities", type: "expense", parent: "5000" },
];

const exchange: readonly CoaTemplateRow[] = [
  { code: "1000", nameKey: "core.coa.assets", type: "asset", group: true },
  { code: "1100", nameKey: "core.coa.cash", type: "asset", parent: "1000" },
  { code: "1200", nameKey: "core.coa.bank", type: "asset", parent: "1000" },
  { code: "1300", nameKey: "core.coa.receivables", type: "asset", parent: "1000" },
  { code: "1400", nameKey: "core.coa.fx_cash", type: "asset", parent: "1000" },
  { code: "2000", nameKey: "core.coa.liabilities", type: "liability", group: true },
  { code: "2100", nameKey: "core.coa.payables", type: "liability", parent: "2000" },
  { code: "3000", nameKey: "core.coa.equity", type: "equity", group: true },
  { code: "3100", nameKey: "core.coa.capital", type: "equity", parent: "3000" },
  { code: "4000", nameKey: "core.coa.income", type: "income", group: true },
  { code: "4100", nameKey: "core.coa.fx_gain", type: "income", parent: "4000" },
  { code: "4200", nameKey: "core.coa.commission", type: "income", parent: "4000" },
  { code: "5000", nameKey: "core.coa.expenses", type: "expense", group: true },
  { code: "5100", nameKey: "core.coa.fx_loss", type: "expense", parent: "5000" },
  { code: "5200", nameKey: "core.coa.rent", type: "expense", parent: "5000" },
  { code: "5300", nameKey: "core.coa.salaries", type: "expense", parent: "5000" },
];

export const CORE_COA_TEMPLATES: readonly CoaTemplate[] = [
  {
    id: "general",
    labelKey: "core.coa.template.general",
    descriptionKey: "core.coa.template.general_hint",
    rows: general,
  },
  {
    id: "exchange",
    labelKey: "core.coa.template.exchange",
    descriptionKey: "core.coa.template.exchange_hint",
    rows: exchange,
  },
];

/** The templates a company can pick for an edition, core ones first. */
export function templatesFor(all: readonly CoaTemplate[], edition: string): readonly CoaTemplate[] {
  return all.filter((t) => !t.editions || t.editions.includes(edition));
}

/** The template to preselect: one made for the edition, else the general chart. */
export function defaultTemplate(all: readonly CoaTemplate[], edition: string): CoaTemplate | undefined {
  const list = templatesFor(all, edition);
  return list.find((t) => t.editions?.includes(edition)) ?? list.find((t) => t.id === "general") ?? list[0];
}

export interface CoaSeedRow {
  code: string;
  name: string;
  type: CoaTemplateRow["type"];
  parent_code?: string;
  is_group: boolean;
}

/** Turns a template into the rows `core.setup.complete` seeds, named in the setup language. */
export function resolveCoa(template: CoaTemplate | undefined, translate: (key: string) => string): CoaSeedRow[] {
  if (!template) return [];
  return template.rows.map((r) => ({
    code: r.code,
    name: translate(r.nameKey),
    type: r.type,
    ...(r.parent ? { parent_code: r.parent } : {}),
    is_group: r.group === true,
  }));
}
