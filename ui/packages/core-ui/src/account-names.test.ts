import { describe, expect, it } from "vitest";
import { localizeAccounts, seedNames } from "./lib";
const acc = (name: string, key: string | null) =>
  ({
    id: name,
    code: "1",
    name,
    type: "asset",
    parent_id: null,
    is_group: false,
    balance: { unit: "X", minor: "0" },
    key,
  }) as never;
const t = (k: string) => `T:${k}`;
describe("seeded account names", () => {
  it("translates a system account named by its key or its seeded English name", () => {
    const out = localizeAccounts([acc("ar", "ar"), acc("Gold stock", "gold_stock")], t as never);
    expect(out.map((a) => a.name)).toEqual(["T:core.account.sys.ar", "T:core.account.sys.gold_stock"]);
  });
  it("keeps a name the user changed and accounts without a key", () => {
    const out = localizeAccounts([acc("My cash", "cash"), acc("Rent", null)], t as never);
    expect(out.map((a) => a.name)).toEqual(["My cash", "Rent"]);
  });
  it("lists the raw key and the English name for report matching", () => {
    expect(seedNames(acc("x", "gold_stock"))).toEqual(["gold_stock", "Gold stock"]);
  });
});
