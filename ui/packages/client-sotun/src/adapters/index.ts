/** Merges the per-area adapter maps. Areas own disjoint ids, so the order does not matter. */
import type { AdapterMap } from "../registry";
import { adapters as access } from "./access";
import { adapters as gold } from "./gold";
import { adapters as ledger } from "./ledger";
import { adapters as money } from "./money";
import { adapters as party } from "./party";
import { adapters as portal } from "./portal";
import { adapters as setup } from "./setup";
import { adapters as stock } from "./stock";
import { adapters as trade } from "./trade";

export const adapters: AdapterMap = {
  ...party,
  ...ledger,
  ...setup,
  ...stock,
  ...trade,
  ...money,
  ...gold,
  ...portal,
  ...access,
};
