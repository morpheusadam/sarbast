import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReferencePane } from "./reference-pane";
import { useOverlay } from "./overlays";

const data: Record<string, unknown> = {
  "core.party.list": [{ id: "p1", name: "Mehrazin", code: "C-1", phone: "" }],
  "core.party.statement": {
    party: { name: "Mehrazin" },
    opening: { unit: "IQD", minor: "0" },
    lines: [{ doc_id: "d1", doc_no: "INV-1", date: "2026-12-20", balance: { unit: "IQD", minor: "500" } }],
  },
  "core.item.list": [{ id: "i1", name: "Ring 21k", code: "R-21", barcode: "", on_hand: "7.5" }],
  "core.stock.moves": [
    { id: "m1", date: "2026-12-21", item_id: "i1", doc_no: "PUR-9", kind: "in", qty: "10" },
    { id: "m2", date: "2026-12-22", item_id: "other", doc_no: "SAL-3", kind: "out", qty: "1" },
  ],
};

vi.mock("@sarbast/client-core", () => ({
  staffReach: () => null,
  useCoreClient: () => ({}),
  capQuery: (_c: unknown, id: string) => ({ queryKey: [id], queryFn: async () => data[id] }),
}));
vi.mock("@sarbast/i18n", () => ({
  dirOf: () => "ltr",
  useLocale: () => "en",
  useT: () => (k: string) => k,
  useFormat: () => ({ money: (m: { minor: string }) => m.minor }),
}));

afterEach(() => {
  cleanup();
  useOverlay.setState({ open: null });
});

const mount = () => {
  useOverlay.setState({ open: "reference" });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReferencePane />
    </QueryClientProvider>,
  );
};

describe("reference pane (Ctrl+.)", () => {
  it("looks up a party: balance and last documents", async () => {
    mount();
    fireEvent.change(screen.getByTestId("reference-search"), { target: { value: "Mehr" } });
    fireEvent.click(await screen.findByTestId("reference-hit"));
    await waitFor(() => expect(screen.getByTestId("reference-balance").textContent).toBe("500"));
    expect(screen.getByText(/INV-1/)).toBeTruthy();
  });

  it("looks up an item: stock on hand and its own recent documents only", async () => {
    mount();
    fireEvent.change(screen.getByTestId("reference-search"), { target: { value: "Ring" } });
    fireEvent.click(await screen.findByTestId("reference-item-hit"));
    await waitFor(() => expect(screen.getByTestId("reference-on-hand").textContent).toBe("7.5"));
    await waitFor(() => expect(screen.getByText(/PUR-9/)).toBeTruthy());
    expect(screen.queryByText(/SAL-3/)).toBeNull();
  });
});
