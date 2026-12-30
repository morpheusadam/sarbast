/**
 * The shop's staff roles in plain words, and the server roles behind each. The server enforces
 * them (crates/sarbast-*); the screens only offer what a role can use.
 */
export const STAFF_ROLES = {
  manager: ["admin"],
  accountant: ["ledger.accountant", "money.manager", "party.manager", "trade.manager", "stock.viewer", "setup.viewer"],
  seller: ["shop.seller"],
  storekeeper: ["shop.keeper"],
  readonly: ["trade.viewer", "stock.viewer", "money.viewer", "party.viewer", "ledger.clerk", "setup.viewer"],
} as const;

export type StaffRole = keyof typeof STAFF_ROLES;

/** Which plain role these server roles amount to; `custom` for a hand-made mix. */
export function staffRole(roles: readonly string[]): StaffRole | "owner" | "custom" {
  if (roles.includes("owner")) return "owner";
  const own = roles.filter((r) => r !== "member");
  const same = (preset: readonly string[]) => own.length === preset.length && preset.every((r) => own.includes(r));
  return (Object.keys(STAFF_ROLES) as StaffRole[]).find((k) => same(STAFF_ROLES[k])) ?? "custom";
}

/** What a seller and a storekeeper open: screen paths and command ids. */
const REACH: Record<string, { paths: readonly string[]; commands: readonly string[] }> = {
  "shop.seller": {
    paths: ["/", "/sales", "/items", "/contacts", "/money", "/instalments", "/settings", "/help"],
    commands: ["new-sale", "pos", "new-contact", "receive"],
  },
  "shop.keeper": {
    paths: [
      "/",
      "/items",
      "/stock",
      "/movements",
      "/stock/transfers",
      "/stock/count",
      "/warehouses",
      "/settings",
      "/help",
    ],
    commands: ["new-item", "barcode-manager"],
  },
};

/** `null` for everybody who may open everything. The same rule as the server's `shop_roles`. */
export function staffReach(roles: readonly string[]): { paths: Set<string>; commands: Set<string> } | null {
  const own = roles.filter((r) => r !== "member");
  if (own.length === 0 || !own.every((r) => r in REACH)) return null;
  return {
    paths: new Set(own.flatMap((r) => REACH[r]?.paths ?? [])),
    commands: new Set(own.flatMap((r) => REACH[r]?.commands ?? [])),
  };
}
