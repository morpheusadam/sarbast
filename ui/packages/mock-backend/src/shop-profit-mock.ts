import { type Invoice, decMul } from "@sarbast/client-core";

import { demoRoles } from "./access-mock";
import { type Store, editionOf } from "./store";
import { iqd } from "./util";

/**
 * The profit line of a sale, as the server answers it. The mock posts no cost, so it takes the item's cost of today.
 */
export function saleProfit(store: Store, sale: Invoice, returns: readonly Invoice[]): Pick<Invoice, "profit"> {
  const sees = demoRoles().some((r) => ["owner", "admin", "stock.manager", "trade.manager"].includes(r));
  if (editionOf(store) !== "inventory" || !sees || sale.kind !== "sale" || sale.status !== "posted") return {};
  let profit = 0n;
  for (const doc of [sale, ...returns.filter((r) => r.status === "posted")]) {
    let cost = 0n;
    for (const line of doc.lines) {
      const item = store.items.find((i) => i.id === line.item_id);
      if (!item || (!item.service && BigInt(item.cost.minor) <= 0n)) return {};
      cost += BigInt(decMul(line.qty, item.cost.minor, 0));
    }
    const made = BigInt(doc.total.minor) - BigInt(doc.tax.minor) - cost;
    profit += doc === sale ? made : -made;
  }
  return { profit: iqd(profit) };
}
