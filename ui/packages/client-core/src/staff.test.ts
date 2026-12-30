import { describe, expect, it } from "vitest";
import { STAFF_ROLES, staffReach, staffRole } from "./staff";

describe("staff roles", () => {
  it("names each preset and calls any other mix custom", () => {
    for (const [name, roles] of Object.entries(STAFF_ROLES)) expect(staffRole(roles)).toBe(name);
    expect(staffRole(["owner"])).toBe("owner");
    expect(staffRole(["trade.manager"])).toBe("custom");
  });

  it("narrows the screens of a seller and a storekeeper only", () => {
    expect(staffReach(["owner"])).toBeNull();
    expect(staffReach(STAFF_ROLES.accountant)).toBeNull();
    expect(staffReach(["shop.seller"])?.paths.has("/purchases")).toBe(false);
    expect(staffReach(["shop.keeper"])?.paths.has("/money")).toBe(false);
    expect(staffReach(["shop.keeper"])?.paths.has("/movements")).toBe(true);
    expect(staffReach(["shop.seller"])?.paths.has("/movements")).toBe(false);
  });
});
