import { describe, expect, it } from "vitest";
import { breakdown, moneyHeads, weightHeads } from "./tafkik-math";

const m = (unit: string, minor: string) => ({ unit, minor }) as never;

describe("weightHeads", () => {
  it("splits owed and owe per karat and counts parties", () => {
    const heads = weightHeads([
      { party_id: "a", karat: 18, weight: "10.5" },
      { party_id: "b", karat: 18, weight: "-4" },
      { party_id: "c", karat: 21, weight: "0" },
    ]);
    expect(heads).toHaveLength(2);
    const h18 = heads.find((h) => h.key === 18)!;
    expect(h18.owed).toBe("10.5");
    expect(h18.owe).toBe("4");
    expect(Number(h18.net)).toBe(6.5);
    expect(h18.parties).toBe(2);
    expect(heads.find((h) => h.key === 21)!.parties).toBe(0);
  });
});

describe("moneyHeads", () => {
  const parties = [{ balance: m("IQD", "500") }, { balance: m("IQD", "-200") }, { balance: m("USD", "70") }];
  it("totals per currency", () => {
    const h = moneyHeads(parties, "");
    expect(h.map((x) => x.key)).toEqual(["IQD", "USD"]);
    expect(h[0]).toMatchObject({ owed: "500", owe: "200", net: "300", parties: 2 });
  });
  it("keeps one currency when asked", () => {
    expect(moneyHeads(parties, "USD").map((x) => x.key)).toEqual(["USD"]);
  });
});

describe("breakdown", () => {
  const parties = [
    { id: "a", name: "A", balance: m("IQD", "0") },
    { id: "b", name: "B", balance: m("IQD", "5") },
    { id: "c", name: "C", balance: m("IQD", "0") },
  ];
  const weights = [{ party_id: "c", karat: 21, weight: "2" }];
  it("hides settled parties", () => {
    expect(breakdown(parties, weights, { hideZero: true, unit: "" }).map((r) => r.party_id)).toEqual(["b", "c"]);
  });
  it("keeps everyone when hideZero is off", () => {
    expect(breakdown(parties, weights, { hideZero: false, unit: "" })).toHaveLength(3);
  });
  it("drops money of other currencies", () => {
    const r = breakdown(parties, [], { hideZero: false, unit: "USD" });
    expect(r.every((x) => x.money === null)).toBe(true);
  });
});
