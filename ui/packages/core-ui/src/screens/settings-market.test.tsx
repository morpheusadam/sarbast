import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyManual } from "../market/providers/fx";
import { readMarketSettings, saveMarketSettings } from "../market/use-market-settings";
import { DEFAULT_MARKET_SETTINGS } from "../market/types";
import { MarketSection } from "./settings-market";

vi.mock("../lib", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useCoreQuery: () => ({ data: undefined }),
  useCoreMutation: () => ({ mutate: () => undefined }),
}));


const KEY = "sarbast.market.settings";
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? '{"keys":{},"manual":{}}') as { metals?: string; keys: Record<string, string>; manual: Record<string, string>; refreshSeconds?: number };

beforeEach(() => {
  localStorage.clear();
  saveMarketSettings(DEFAULT_MARKET_SETTINGS);
  localStorage.clear();
});
afterEach(cleanup);

describe("MarketSection", () => {
  it("renders the three provider cards with no key field for the free defaults", () => {
    render(<MarketSection />);
    expect(screen.getByTestId("settings-market-panel")).toBeTruthy();
    for (const k of ["metals", "fx", "crypto"]) expect(screen.getByTestId(`market-card-${k}`)).toBeTruthy();
    expect(screen.queryByTestId("market-key-metals")).toBeNull();
    expect(screen.queryByTestId("market-key-fx")).toBeNull();
  });

  it("shows the key field for a keyed provider and persists the key and a manual rate", () => {
    render(<MarketSection />);
    fireEvent.change(screen.getByTestId("market-provider-metals"), { target: { value: "metals-dev" } });
    expect(stored().metals).toBe("metals-dev");
    const key = screen.getByTestId("market-key-metals") as HTMLInputElement;
    expect(key.type).toBe("password");
    expect(screen.getByTestId("market-key-missing-metals")).toBeTruthy();
    fireEvent.change(key, { target: { value: "abc123" } });
    expect(stored().keys["metals-dev"]).toBe("abc123");
    expect(screen.queryByTestId("market-key-missing-metals")).toBeNull();
    fireEvent.click(screen.getByTestId("market-key-toggle-metals"));
    expect((screen.getByTestId("market-key-metals") as HTMLInputElement).type).toBe("text");
    fireEvent.change(screen.getByTestId("market-manual-IQD"), { target: { value: "1500" } });
    expect(stored().manual.IQD).toBe("1500");
    fireEvent.change(screen.getByTestId("market-refresh"), { target: { value: "0" } });
    expect(stored().refreshSeconds).toBe(0);
  });

  it("offers an optional key for CoinGecko", () => {
    render(<MarketSection />);
    fireEvent.change(screen.getByTestId("market-provider-crypto"), { target: { value: "coingecko" } });
    expect(screen.getByTestId("market-key-crypto")).toBeTruthy();
    expect(screen.queryByTestId("market-key-missing-crypto")).toBeNull();
  });

  it("applies manual rates typed with Persian or Arabic digits and flags invalid text", () => {
    const r = applyManual({ IQD: 1310 }, { IQD: "۱٬۵۲۰٫۵", TRY: "٣٢", AED: "abc", IRR: "-5" });
    expect(r.rates.IQD).toBe(1520.5);
    expect(r.rates.TRY).toBe(32);
    expect(r.rates.AED).toBeUndefined();
    expect(r.rates.IRR).toBeUndefined();
    saveMarketSettings({ ...DEFAULT_MARKET_SETTINGS, manual: { IQD: "abc" } });
    render(<MarketSection />);
    expect(screen.getByTestId("market-manual-IQD").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByTestId("market-manual-TRY").getAttribute("aria-invalid")).toBeNull();
    act(() => saveMarketSettings({ ...DEFAULT_MARKET_SETTINGS, manual: { IQD: "۱۵۰۰" } }));
    expect(screen.getByTestId("market-manual-IQD").getAttribute("aria-invalid")).toBeNull();
  });

  it("hides the key again when the provider is switched", () => {
    render(<MarketSection />);
    fireEvent.change(screen.getByTestId("market-provider-metals"), { target: { value: "metals-dev" } });
    fireEvent.click(screen.getByTestId("market-key-toggle-metals"));
    expect((screen.getByTestId("market-key-metals") as HTMLInputElement).type).toBe("text");
    fireEvent.change(screen.getByTestId("market-provider-metals"), { target: { value: "metalpriceapi" } });
    expect((screen.getByTestId("market-key-metals") as HTMLInputElement).type).toBe("password");
  });

  it("falls back to defaults when the stored settings are corrupted", () => {
    render(<MarketSection />);
    localStorage.setItem(KEY, JSON.stringify({ metals: "nope", fx: 5, crypto: "coingecko", refreshSeconds: 7, keys: { "metals-dev": 1, x: "k" }, manual: [] }));
    window.dispatchEvent(new StorageEvent("storage", { key: KEY }));
    const s = readMarketSettings();
    expect(s.metals).toBe(DEFAULT_MARKET_SETTINGS.metals);
    expect(s.fx).toBe(DEFAULT_MARKET_SETTINGS.fx);
    expect(s.crypto).toBe("coingecko");
    expect(s.refreshSeconds).toBe(DEFAULT_MARKET_SETTINGS.refreshSeconds);
    expect(s.keys).toEqual({ x: "k" });
    expect(s.manual).toEqual({});
  });
});
