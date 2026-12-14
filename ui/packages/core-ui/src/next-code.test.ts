import { describe, expect, it } from "vitest";
import { nextAccountCode } from "./next-code";
const acc = (code: string, type: string, parent: string | null) =>
  ({
    id: code,
    code,
    name: code,
    type,
    parent_id: parent,
    is_group: false,
    balance: { unit: "X", minor: "0" },
  }) as never;
describe("nextAccountCode", () => {
  const chart = [
    acc("1100", "asset", "p"),
    acc("1109", "asset", "p"),
    acc("S-1100", "asset", "p"),
    acc("2000", "liability", null),
  ];
  it("adds one to the highest numeric sibling", () => {
    expect(nextAccountCode(chart, "asset", "p")).toBe("1110");
  });
  it("uses the top accounts of the type when no parent is chosen", () => {
    expect(nextAccountCode(chart, "liability", "")).toBe("2001");
  });
  it("gives nothing when there is no numeric sibling", () => {
    expect(nextAccountCode(chart, "income", "")).toBe("");
  });
});
