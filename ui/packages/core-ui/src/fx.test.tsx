import type { IsoDate } from "@sarbast/client-core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FxRateBlock, NO_FX } from "./fx";

const setRate = vi.fn(async () => ({ ok: true }));
const refetch = vi.fn(async () => undefined);
let quote: Record<string, unknown> = {};

vi.mock("./lib", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useCoreQuery: (id: string) => ({ data: id === "core.settings.get" ? undefined : quote, refetch }),
  useCoreMutation: (id: string) => ({
    isPending: false,
    mutateAsync: id === "core.rate.set" ? setRate : vi.fn(),
  }),
  useMoney: () => ({ full: (m: { minor: string }) => m.minor }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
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
