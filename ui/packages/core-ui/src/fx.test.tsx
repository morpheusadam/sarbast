import type { IsoDate } from "@sarbast/client-core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { FxRateBlock, NO_FX, RatePanel, useTypedBase } from "./fx";
import { baseUnit } from "@sarbast/i18n";

const setRate = vi.fn(async () => ({ ok: true }));
const refetch = vi.fn(async () => undefined);
let quote: Record<string, unknown> = {};
let fetchRate: () => Promise<unknown> = async () => undefined;
let shop = false;

vi.mock("./shop", async (orig) => ({ ...(await orig<Record<string, unknown>>()), useShop: () => shop }));

vi.mock("./lib", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useCoreQuery: (id: string) => ({ data: id === "core.settings.get" ? undefined : quote, refetch }),
  useCoreMutation: (id: string) => ({
    isPending: false,
    mutateAsync: id === "core.rate.set" ? setRate : () => fetchRate(),
  }),
  useMoney: () => ({ full: (m: { minor: string }) => m.minor }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  shop = false;
  fetchRate = async () => undefined;
});

const block = (value = NO_FX) => (
  <FxRateBlock unit="USD" date={"2026-12-24" as IsoDate} amount="100" value={value} onChange={() => undefined} />
);

describe("FxRateBlock rate states", () => {
  it("warns when the table rate is older than the document date", () => {
    quote = { rate: "1450", rate_date: "2026-12-20", stale: true };
    render(block());
    expect(screen.getByTestId("fx-stale").textContent).toContain("2026-12-20");
    expect(screen.queryByTestId("fx-missing")).toBeNull();
  });

  it("shows a missing-rate message, never a silent zero", () => {
    quote = { rate: null, rate_date: null, stale: false };
    render(block());
    expect(screen.getByTestId("fx-missing")).toBeTruthy();
    expect(screen.queryByTestId("fx-equivalent")).toBeNull();
  });

  it("saves a typed rate as the rate of the document day", async () => {
    quote = { rate: null, rate_date: null, stale: false };
    render(block({ rate: "1460", source: "manual", at: "" }));
    fireEvent.click(screen.getByTestId("fx-save-rate"));
    await waitFor(() => expect(setRate).toHaveBeenCalledWith({ code: "USD", rate: "1460", date: "2026-12-24" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("offers no save button while the table already has the day's rate", () => {
    quote = { rate: "1450", rate_date: "2026-12-24", stale: false };
    render(block({ rate: "1450", source: "manual", at: "" }));
    expect(screen.queryByTestId("fx-save-rate")).toBeNull();
  });
});

describe("RatePanel", () => {
  const panel = (unit: string, onUnit = vi.fn(), onChange = vi.fn()) => (
    <RatePanel
      accounts={[]}
      unit={unit}
      onUnit={onUnit}
      date={"2026-12-24" as IsoDate}
      amount="100"
      value={NO_FX}
      onChange={onChange}
      label="cur"
    />
  );

  it("shows only the picker for the base currency", () => {
    quote = { rate: null, rate_date: null, stale: false };
    render(panel(baseUnit()));
    expect(screen.getByTestId("currency-chip")).toBeTruthy();
    expect(screen.queryByTestId("fx-block")).toBeNull();
  });

  it("adds the rate line for a foreign currency", () => {
    quote = { rate: "1450", rate_date: "2026-12-24", stale: false };
    render(panel("USD"));
    expect(screen.getByTestId("fx-block")).toBeTruthy();
  });

  it("clears the rate when the currency changes", () => {
    quote = { rate: null, rate_date: null, stale: false };
    const onUnit = vi.fn();
    const onChange = vi.fn();
    render(panel(baseUnit(), onUnit, onChange));
    const sel = screen.getByTestId("currency-chip") as HTMLSelectElement;
    const other = [...sel.options].map((o) => o.value).find((v) => v !== baseUnit());
    if (!other) return;
    fireEvent.change(sel, { target: { value: other } });
    expect(onUnit).toHaveBeenCalledWith(other);
    expect(onChange).toHaveBeenCalledWith(NO_FX);
  });
});

describe("useDocCurrencies (G-A41)", () => {
  it("offers the company's active non-base currencies", async () => {
    const { useDocCurrencies } = await import("./fx");
    const { renderHook } = await import("@testing-library/react");
    quote = [
      { code: "EUR", active: true, base: false },
      { code: "GBP", active: false, base: false },
    ] as unknown as Record<string, unknown>;
    const { result } = renderHook(() => useDocCurrencies([]));
    expect(result.current).toContain("EUR");
    expect(result.current).not.toContain("GBP");
    quote = {};
  });
});

describe("a market rate that arrives late", () => {
  function Form() {
    const [fx, setFx] = useState(NO_FX);
    const [base, setBase] = useState("");
    const { typedBase, mayFill, changeFx } = useTypedBase(fx, setFx);
    return (
      <>
        <FxRateBlock
          unit="USD"
          date={"2026-12-24" as IsoDate}
          amount="10"
          value={fx}
          onChange={changeFx}
          onBase={(b) => b !== null && mayFill() && setBase("filled")}
        />
        <input
          data-testid="base"
          value={base}
          onChange={(e) => {
            typedBase(e.target.value);
            setBase(e.target.value);
          }}
        />
      </>
    );
  }
  const value = (id: string) => screen.getByTestId<HTMLInputElement>(id).value;
  const late = () => {
    let arrive: (q: unknown) => void = () => undefined;
    fetchRate = () => new Promise((resolve) => (arrive = resolve));
    quote = { rate: null, rate_date: null, stale: false };
    render(<Form />);
    return () => act(async () => arrive({ rate: "1310", source: "feed", at: "2026-12-24T10:00:00Z" }));
  };

  it("fills an untouched base amount", async () => {
    const arrive = late();
    await arrive();
    expect(value("fx-rate")).toBe("1310");
    expect(value("base")).toBe("filled");
  });

  it("does not replace a rate the user typed", async () => {
    const arrive = late();
    fireEvent.change(screen.getByTestId("fx-rate"), { target: { value: "1500" } });
    await arrive();
    expect(value("fx-rate")).toBe("1500");
  });

  it("does not replace a base amount the user typed, until the user sets a rate", async () => {
    const arrive = late();
    fireEvent.change(screen.getByTestId("base"), { target: { value: "15000" } });
    await arrive();
    expect(value("fx-rate")).toBe("1310");
    expect(value("base")).toBe("15000");
    fireEvent.click(screen.getByTestId("fx-live"));
    fireEvent.change(screen.getByTestId("fx-rate"), { target: { value: "1500" } });
    expect(value("base")).toBe("filled");
  });
});

describe("the rate a foreign row starts on", () => {
  const rowFor = (unit: string) => (
    <FxRateBlock unit={unit} date={"2026-12-24" as IsoDate} amount="100" value={NO_FX} onChange={() => undefined} />
  );
  it.each([
    ["a gold company still asks the live feed", false, 2],
    ["a shop keeps the typed or table rate and asks no live feed", true, 0],
  ])("%s", (_name, isShop, calls) => {
    shop = isShop;
    quote = { rate: "1450", rate_date: "2026-12-24", stale: false };
    const fetch = vi.fn(() => new Promise<never>(() => undefined));
    fetchRate = fetch;
    const view = render(rowFor("USD"));
    view.rerender(rowFor("EUR"));
    expect(fetch).toHaveBeenCalledTimes(calls);
    expect(screen.getByTestId<HTMLInputElement>("fx-live").checked).toBe(!isShop);
  });
});
