import type { Account } from "@sarbast/client-core";
import { describe, expect, it } from "vitest";
import { contextOfKind, defaultAccountFor } from "./party-account";

const acc = (id: string, key: string | null, extra: Partial<Account> = {}) =>
  ({ id, code: id, name: id, type: "asset", parent_id: null, is_group: false, key, ...extra }) as unknown as Account;
const chart = [acc("a1", "ar"), acc("a2", "ap"), acc("a3", "general_expense"), acc("a4", null)];

describe("party default account by context (FLOW-4.2)", () => {
  it("maps sale, purchase and expense to receivable, payable and expense", () => {
    expect(defaultAccountFor("sale", chart)).toBe("a1");
    expect(defaultAccountFor("purchase", chart)).toBe("a2");
    expect(defaultAccountFor("expense", chart)).toBe("a3");
  });
  it("returns null when the chart lacks the account or it is a group/inactive", () => {
    expect(defaultAccountFor("sale", [acc("x", null)])).toBeNull();
    expect(defaultAccountFor("sale", [acc("g", "ar", { is_group: true })])).toBeNull();
    expect(defaultAccountFor("sale", [acc("i", "ar", { active: false })])).toBeNull();
  });
  it("derives the context from the person kind", () => {
    expect(contextOfKind("supplier" as never)).toBe("purchase");
    expect(contextOfKind("customer" as never)).toBe("sale");
    expect(contextOfKind(undefined)).toBe("sale");
  });
});
