import type { Item, PriceList } from "@sarbast/client-core";
import { decMul } from "@sarbast/client-core";

/**
 * The item as a customer on this price list pays it; retail when the item has no price on the list. A pack never costs
 * them more than its pieces do.
 */
export function atPriceList(item: Item, list: PriceList | undefined): Item {
  const own = list === "wholesale" ? item.wholesale_price : list === "colleague" ? item.colleague_price : null;
  if (!own) return item;
  const pack = item.pack;
  const dearer = pack?.price?.unit === own.unit && BigInt(pack.price.minor) > BigInt(decMul(pack.size, own.minor, 0));
  return { ...item, price: own, pack: dearer ? { ...pack, price: null } : pack };
}
