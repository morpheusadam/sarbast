import { describe, expect, it } from "vitest";
import { baseFromRate, lineProblem } from "./opening-logic";

describe("lineProblem", () => {
  const ok = { ref: "a", amountMinor: "100", foreign: false, baseMinor: null };
  it("names the first thing wrong, in filling order", () => {
    expect(lineProblem({ ...ok, ref: "" })).toBe("ref");
    expect(lineProblem({ ...ok, amountMinor: null })).toBe("amount");
    expect(lineProblem({ ...ok, amountMinor: "0" })).toBe("amount");
    expect(lineProblem({ ...ok, amountMinor: "-5" })).toBe("amount");
    expect(lineProblem({ ...ok, foreign: true })).toBe("base");
    expect(lineProblem({ ...ok, foreign: true, baseMinor: "50" })).toBeNull();
    expect(lineProblem(ok)).toBeNull();
  });
});

describe("baseFromRate", () => {
  const rates = [
    { code: "USD", rate: "1400", date: "2026-01-01" },
    { code: "USD", rate: "1500", date: "2026-06-01" },
    { code: "EUR", rate: "1600" },
  ];
  it("uses the latest rate in force on the date", () => {
    expect(baseFromRate("10", "USD", rates, "2026-03-01", 0)).toBe("14000");
    expect(baseFromRate("10", "USD", rates, "2026-07-01", 0)).toBe("15000");
    expect(baseFromRate("2", "EUR", rates, "2026-07-01", 0)).toBe("3200");
  });
  it("lets a document rate dated on the document day win over the table", () => {
    const withDoc = [...rates, { code: "USD", rate: "1550", date: "2026-07-01" }];
    expect(baseFromRate("10", "USD", withDoc, "2026-07-01", 0)).toBe("15500");
  });
  it("leaves the value empty when no rate or no number", () => {
    expect(baseFromRate("10", "GBP", rates, "2026-07-01", 0)).toBe("");
    expect(baseFromRate("x", "USD", rates, "2026-07-01", 0)).toBe("");
    expect(baseFromRate("10", "USD", rates, "2025-01-01", 0)).toBe("");
  });
});
