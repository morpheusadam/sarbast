import type { IsoDate } from "@sarbast/client-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DaySheetView } from "./day-sheet";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = (minor: string) => ({ minor, currency: "IQD" });
let empty = false;
const book = {
  id: "daybook",
  from: "2026-12-22",
  to: "2026-12-22",
  columns: [
    { key: "no", label: "number", kind: "text" },
    { key: "amt", label: "amount", kind: "money" },
  ],
  rows: [{ no: "JV-0001", amt: m("1500") }],
  totals: null,
  chart: null,
};
const banks = { ...book, id: "bank_accounts", rows: [{ no: "Main bank", amt: m("9000") }] };
vi.mock("../lib", () => ({
  useDynamicT: () => (k: string) => k,
  useMoney: () => ({ amount: (x: { minor: string }) => `AMT${x.minor}` }),
  useCoreQuery: (id: string, input: { id?: string }) => {
    if (id === "core.cashcount.setup") return { data: { account_id: "a", expected: m("700"), denominations: [] } };
    const data = empty ? { ...book, rows: [] } : input.id === "daybook" ? book : banks;
    return { data };
  },
}));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  empty = false;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const date = "2026-12-22" as IsoDate;

describe("DaySheetView", () => {
  it("renders daybook, cash box and balances from data", () => {
    act(() => root.render(<DaySheetView date={date} />));
    expect(host.querySelector("[data-testid=day-sheet-daybook]")?.textContent).toContain("JV-0001");
    expect(host.querySelector("[data-testid=day-sheet-daybook]")?.textContent).toContain("AMT1500");
    expect(host.querySelector("[data-testid=day-sheet-cash-expected]")?.textContent).toBe("AMT700");
    expect(host.querySelector("[data-testid=day-sheet-balances]")?.textContent).toContain("Main bank");
  });
  it("renders an empty day without error", () => {
    empty = true;
    act(() => root.render(<DaySheetView date={date} />));
    expect(host.querySelector("[data-testid=day-sheet]")).not.toBeNull();
    expect(host.querySelector("[data-testid=day-sheet-daybook] table")).toBeNull();
    expect(host.querySelector("[data-testid=day-sheet-daybook] p")).not.toBeNull();
  });
});
