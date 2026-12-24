import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CurrenciesWidget } from "./currencies";
import { CURRENCY_SETS, getQuote, getSeries, SERIES_POINTS } from "./currency-data";

vi.mock("../lib", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useCoreQuery: () => ({ data: undefined }),
  useCoreMutation: () => ({ mutate: () => undefined }),
}));


const KEY = "sarbast.home.currencies";

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = RO;
  localStorage.clear();
});
afterEach(cleanup);

const rows = () => screen.getAllByTestId(/^currency-row-/).map((el) => el.getAttribute("data-testid"));

describe("currency data", () => {
  it("is deterministic and has the 48h hourly shape", () => {
    const a = getSeries("BTC");
    expect(a).toHaveLength(SERIES_POINTS);
    expect(getSeries("BTC")).toBe(a);
    expect(getQuote("BTC").price).toBe(a[a.length - 1]!.value);
    for (const c of [...CURRENCY_SETS.fiat, ...CURRENCY_SETS.crypto]) {
      const q = getQuote(c.symbol);
      expect(q.price).toBeGreaterThan(c.base * 0.7);
      expect(q.price).toBeLessThan(c.base * 1.3);
    }
  });
});

describe("CurrenciesWidget", () => {
  it("starts on the gold-related set and switches to crypto and back", () => {
    render(<CurrenciesWidget />);
    expect(screen.getByTestId("widget-currencies")).toBeTruthy();
    // No country profile in this test, so the default is USD + EUR (a profile adds its own currencies first).
    expect(rows()).toEqual(["USD", "EUR"].map((s) => `currency-row-${s}`));
    expect(screen.getByTestId("currency-selected").getAttribute("data-symbol")).toBe("USD");

    fireEvent.click(screen.getByTestId("currency-mode-crypto"));
    expect(rows()).toEqual(["BTC", "ETH"].map((s) => `currency-row-${s}`));
    expect(screen.getByTestId("currency-selected").getAttribute("data-symbol")).toBe("BTC");

    fireEvent.click(screen.getByTestId("currency-mode-fiat"));
    expect(rows()[0]).toBe("currency-row-USD");
  });

  it("remembers the mode", () => {
    const first = render(<CurrenciesWidget />);
    fireEvent.click(screen.getByTestId("currency-mode-crypto"));
    expect(localStorage.getItem(KEY)).toBe("crypto");
    first.unmount();
    render(<CurrenciesWidget />);
    expect(rows()[0]).toBe("currency-row-BTC");
    expect(screen.getByTestId("currency-mode-crypto").getAttribute("aria-pressed")).toBe("true");
  });

  it("selects a row for the main chart", () => {
    render(<CurrenciesWidget />);
    fireEvent.click(screen.getByTestId("currency-row-EUR"));
    expect(screen.getByTestId("currency-selected").getAttribute("data-symbol")).toBe("EUR");
    expect(screen.getByTestId("currency-chart").getAttribute("data-symbol")).toBe("EUR");
    expect(screen.getByTestId("currency-row-EUR").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("currency-row-USD").getAttribute("aria-pressed")).toBe("false");
  });
});
