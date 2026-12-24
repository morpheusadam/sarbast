import { lastOr, writeLast } from "@sarbast/ui-kit";
import { describe, expect, it } from "vitest";

const KINDS = ["customer", "supplier", "both", "employee", "other"] as const;

describe("last-used defaults for contacts and paylink (FLOW-4.4)", () => {

  it("contacts start from the last kind created, and ignore a stale value", () => {
    expect(lastOr("contacts.kind", KINDS, "customer")).toBe("customer");
    writeLast("contacts.kind", "supplier");
    expect(lastOr("contacts.kind", KINDS, "customer")).toBe("supplier");
    writeLast("contacts.kind", "gone");
    expect(lastOr("contacts.kind", KINDS, "customer")).toBe("customer");
  });

  it("paylink keeps one last party per kind and only while it is still listed", () => {
    writeLast("paylink.party.customer", "p1");
    expect(lastOr("paylink.party.customer", ["p1", "p2"], "")).toBe("p1");
    expect(lastOr("paylink.party.supplier", ["p1", "p2"], "")).toBe("");
    expect(lastOr("paylink.party.customer", ["p2"], "")).toBe("");
  });
});
