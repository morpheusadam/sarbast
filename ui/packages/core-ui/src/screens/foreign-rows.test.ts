import { describe, expect, it } from "vitest";
import { foreignRows } from "./foreign-rows";

describe("foreignRows", () => {
  const list = [
    {
      party_id: "a",
      balance: [
        { unit: "USD", minor: "5000" },
        { unit: "EUR", minor: "0" },
      ],
    },
    { party_id: "b", balance: [{ unit: "EUR", minor: "-200" }] },
  ];
  it("returns the party's non-zero foreign cells", () => {
    expect(foreignRows(list, "a")).toEqual([{ unit: "USD", minor: "5000" }]);
    expect(foreignRows(list, "b")).toEqual([{ unit: "EUR", minor: "-200" }]);
  });
  it("is empty for an unknown party or no data", () => {
    expect(foreignRows(list, "z")).toEqual([]);
    expect(foreignRows(undefined, "a")).toEqual([]);
  });
});

import { statementUnits } from "./foreign-rows";

describe("statementUnits", () => {
  it("puts the base first, then each other unit once", () => {
    expect(statementUnits("IQD", [{ unit: "USD" }, { unit: "IQD" }, { unit: "EUR" }, { unit: "USD" }])).toEqual([
      "IQD",
      "EUR",
      "USD",
    ]);
  });
  it("is just the base for a party with no balances", () => {
    expect(statementUnits("IQD", undefined)).toEqual(["IQD"]);
  });
});
