import type { CoaTemplate } from "@sarbast/sdk";

/** The starter chart of a gold shop: gold stock, gold owed to customers, making charge, cheques in hand. */
export const GOLD_SHOP_COA: CoaTemplate = {
  id: "gold_shop",
  labelKey: "core.coa.template.gold_shop",
  descriptionKey: "core.coa.template.gold_shop_hint",
  editions: ["gold"],
  rows: [
    { code: "1000", nameKey: "core.coa.assets", type: "asset", group: true },
    { code: "1100", nameKey: "core.coa.cash", type: "asset", parent: "1000" },
    { code: "1200", nameKey: "core.coa.bank", type: "asset", parent: "1000" },
    { code: "1300", nameKey: "core.coa.receivables", type: "asset", parent: "1000" },
    { code: "1400", nameKey: "core.coa.gold_stock", type: "asset", parent: "1000" },
    { code: "1500", nameKey: "core.coa.cheques", type: "asset", parent: "1000" },
    { code: "2000", nameKey: "core.coa.liabilities", type: "liability", group: true },
    { code: "2100", nameKey: "core.coa.payables", type: "liability", parent: "2000" },
    { code: "2200", nameKey: "core.coa.gold_owed", type: "liability", parent: "2000" },
    { code: "3000", nameKey: "core.coa.equity", type: "equity", group: true },
    { code: "3100", nameKey: "core.coa.capital", type: "equity", parent: "3000" },
    { code: "4000", nameKey: "core.coa.income", type: "income", group: true },
    { code: "4100", nameKey: "core.coa.gold_sales", type: "income", parent: "4000" },
    { code: "4200", nameKey: "core.coa.making_charge", type: "income", parent: "4000" },
    { code: "5000", nameKey: "core.coa.expenses", type: "expense", group: true },
    { code: "5100", nameKey: "core.coa.gold_cost", type: "expense", parent: "5000" },
    { code: "5200", nameKey: "core.coa.rent", type: "expense", parent: "5000" },
    { code: "5300", nameKey: "core.coa.salaries", type: "expense", parent: "5000" },
  ],
};
