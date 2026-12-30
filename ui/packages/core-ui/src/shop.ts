import { type Item, type ItemUnit, type Warehouse } from "@sarbast/client-core";
import { type MessageKey, useT } from "@sarbast/i18n";
import { useModules } from "@sarbast/sdk";
import { useCoreQuery } from "./lib";

export const ITEM_UNITS: readonly ItemUnit[] = ["piece", "gram", "box", "kg", "meter"];

/** True in the Sales & Inventory edition. Shared screens keep what they show in the other editions. */
export function useShop(): boolean {
  return useModules().profile?.id === "inventory";
}

/**
 * Sales & Inventory opens with the simple screens in `classic/`, made like the old program shop owners come from.
 * The fuller screens stay in the code for later; this device key brings them back (the tests of those screens set it).
 */
export function useClassic(): boolean {
  return useShop() && localStorage.getItem("sarbast.shop.screens") !== "full";
}

/** True in Sales & Inventory for whoever the server sends no cost: the value of stock is left out. */
export function useCostHidden(): boolean {
  const shop = useShop();
  return useCoreQuery("core.system.hello", {}).data?.sees_cost === false && shop;
}

/** The name of an item's unit: the shop's own word for it, else the translated one. */
export function useUnitName(): (item: Pick<Item, "unit" | "unit_label">) => string {
  const t = useT();
  return (item) => item.unit_label || t(`core.unit.${item.unit}`);
}

/** The first warehouse keeps its seeded English name until the owner renames it; show it translated. */
export function warehouseName(w: Pick<Warehouse, "name">, t: (key: MessageKey) => string): string {
  return w.name === "Main warehouse" ? t("core.warehouse.main") : w.name;
}

type Example = "company" | "address" | "brand" | "item_name" | "club_levels" | "trade";

/** The made-up sample written in an empty field: a shop's own, not the gold trade's. */
export function useExample(): (of: Example) => string {
  const t = useT();
  const shop = useShop();
  return (of) => t(shop ? `core.shop.example.${of}` : `core.example.${of}`);
}
