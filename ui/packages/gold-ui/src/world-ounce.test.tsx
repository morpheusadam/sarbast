import { TransportProvider } from "@sarbast/client-core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { WorldOunceOffer } from "./rates";

afterEach(cleanup);

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TransportProvider transport={{} as never}>{ui}</TransportProvider>
    </QueryClientProvider>,
  );

const live = (usd: string) => () => ({ usd, updatedAt: Date.now() });

it("offers the live price and fills the box only when asked", () => {
  const onUse = vi.fn();
  wrap(<WorldOunceOffer current="" onUse={onUse} usePrice={live("4012.30")} />);
  expect(screen.getByTestId("world-ounce").textContent).toContain("4012.30");
  expect(onUse).not.toHaveBeenCalled();
  screen.getByTestId("world-ounce-use").click();
  expect(onUse).toHaveBeenCalledWith("4012.30");
});

it("shows nothing while no real price was read", () => {
  const { container } = wrap(<WorldOunceOffer current="" onUse={() => {}} usePrice={() => null} />);
  expect(container.innerHTML).toBe("");
});
