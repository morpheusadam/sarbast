import type { MenuNode, MenuTarget } from "@sarbast/sdk";
import { describe, expect, it } from "vitest";
import { coreModule } from "./index";
import { generalProfile } from "./profile/general";
import { inventoryProfile } from "./profile/inventory";

const walk = (nodes: readonly MenuNode[]): MenuNode[] => nodes.flatMap((n) => [n, ...walk(n.children ?? [])]);
const leaves = (nodes: readonly MenuNode[]) => walk(nodes).filter((n) => n.target);
const key = (t: MenuTarget) => `${t.kind}:${t.kind === "route" ? t.path : t.id}`;

const routes = coreModule.routes;
const commands = coreModule.commands ?? [];
const reports = coreModule.reports ?? [];

describe.each([
  ["general", generalProfile],
  ["inventory", inventoryProfile],
])("%s profile tree", (_name, profile) => {
  const nodes = walk(profile.menu);
  const ls = leaves(profile.menu);

  it("has unique node ids and unique targets", () => {
    const ids = nodes.map((n) => n.id);
    expect(ids.filter((x, i) => ids.indexOf(x) !== i)).toEqual([]);
    const ks = ls.map((n) => key(n.target as MenuTarget));
    expect(ks.filter((x, i) => ks.indexOf(x) !== i)).toEqual([]);
  });

  it("has only sections with children, only leaves with a target, and no gold items", () => {
    for (const n of nodes) expect(Boolean(n.children) !== Boolean(n.target)).toBe(true);
    for (const n of ls) expect(key(n.target as MenuTarget)).not.toContain("gold");
  });

  it("points every leaf at a screen, command or report the core module provides", () => {
    for (const n of ls) {
      const t = n.target as MenuTarget;
      if (t.kind === "route")
        expect(
          routes.some((r) => r.path === t.path || r.path === t.path.replace(/^\/settings\/.+/, "/settings/$section")),
        ).toBe(true);
      if (t.kind === "command") expect(commands.some((c) => c.id === t.id)).toBe(true);
      if (t.kind === "report") expect(reports.some((r) => r.id === t.id)).toBe(true);
    }
  });

  it("gives every route leaf an icon (its own or its nav item's)", () => {
    for (const n of ls) {
      const t = n.target as MenuTarget;
      if (t.kind === "route") expect(Boolean(n.icon) || coreModule.nav.some((i) => i.path === t.path)).toBe(true);
    }
  });
});

describe("general profile", () => {
  const paths = new Set(
    leaves(generalProfile.menu).flatMap((n) => {
      const t = n.target as MenuTarget;
      if (t.kind === "route") return [t.path];
      if (t.kind === "command") return [commands.find((c) => c.id === t.id)?.path ?? ""];
      return [];
    }),
  );
  it("offers the simple accounting set: sales, purchases, parties, cash and bank, expenses, settings", () => {
    for (const p of [
      "/",
      "/sales",
      "/purchases",
      "/expenses",
      "/contacts",
      "/money",
      "/cheques",
      "/bank-rec",
      "/items",
      "/documents",
      "/settings",
      "/audit",
    ])
      expect(paths).toContain(p);
  });
  it("leaves out stock, stock count, warehouse and the extras", () => {
    for (const p of [
      "/stock",
      "/stock/count",
      "/instalments",
      "/cash-count",
      "/transfer-reading",
      "/messages",
      "/close",
      "/tax-portal",
      "/developer",
    ])
      expect(paths).not.toContain(p);
  });
  it("lists the basic reports once and no stock or gold report", () => {
    const ids = leaves(generalProfile.menu).flatMap((n) => (n.target?.kind === "report" ? [n.target.id] : []));
    expect(ids.filter((x, i) => ids.indexOf(x) !== i)).toEqual([]);
    for (const r of ["profit_loss", "balance_sheet", "trial_balance", "sales_daily", "party_list"])
      expect(ids).toContain(r);
    for (const r of ["stock_valuation", "price_archive", "item_performance"]) expect(ids).not.toContain(r);
  });
  it("keeps every hidden screen registered so a saved link still opens", () => {
    for (const p of ["/stock", "/stock/count", "/instalments"]) expect(routes.some((r) => r.path === p)).toBe(true);
  });
});

describe("inventory profile", () => {
  const paths = leaves(inventoryProfile.menu).flatMap((n) => {
    const t = n.target as MenuTarget;
    return t.kind === "route"
      ? [t.path]
      : t.kind === "command"
        ? [commands.find((c) => c.id === t.id)?.path ?? ""]
        : [];
  });
  const reps = leaves(inventoryProfile.menu).flatMap((n) => (n.target?.kind === "report" ? [n.target.id] : []));
  it("keeps the stock screens", () => {
    for (const p of ["/items", "/stock", "/stock/count", "/purchases", "/sales", "/contacts"])
      expect(paths).toContain(p);
    expect(reps).toContain("stock_movement");
  });
  it("carries the money, the books and the financial reports a shop needs", () => {
    for (const p of [
      "/pos",
      "/money",
      "/cheques",
      "/expenses",
      "/bank-rec",
      "/cash-count",
      "/accounts",
      "/ledger",
      "/journal",
    ])
      expect(paths).toContain(p);
    expect(paths).toContain("/reports");
    for (const r of ["profit_loss", "trial_balance", "daybook", "account_balances"]) expect(reps).toContain(r);
  });
  it("opens short: at most 24 destinations, the rest folded under More", () => {
    const open = inventoryProfile.menu.filter((n) => !n.startsClosed);
    expect(leaves(open).length).toBeLessThanOrEqual(24);
    expect(inventoryProfile.menu.filter((n) => n.startsClosed).map((n) => n.id)).toEqual(["group-more"]);
  });
});
