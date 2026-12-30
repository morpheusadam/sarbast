import type { Item } from "@sarbast/client-core";
import { MockTransport } from "@sarbast/mock-backend";
import { App } from "@sarbast/shell";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { modules } from "./composition";

afterEach(cleanup);

it("keeps the codes scanned before the goods have arrived", async () => {
  const mt = new MockTransport({ latencyMs: 0, edition: "inventory" });
  const listed = await mt.call("core.item.list", {});
  if (!listed.ok) throw new Error("goods");
  const codes = (listed.value as Item[]).filter((i) => i.active && /^\d{6,}$/.test(i.barcode ?? "")).slice(0, 2);
  expect(codes).toHaveLength(2);

  let arrive = () => {};
  const goods = new Promise<void>((done) => {
    arrive = done;
  });
  const call = mt.call.bind(mt);
  mt.call = (async (id: string, input: unknown, ...rest: []) => {
    if (id === "core.item.list") await goods;
    return call(id, input, ...rest);
  }) as typeof mt.call;

  render(<App transport={mt} modules={modules} history="memory" initialPath="/counter" />);
  const search = await screen.findByTestId("counter-search", {}, { timeout: 10_000 });
  for (const { barcode } of codes) {
    fireEvent.change(search, { target: { value: barcode } });
    fireEvent.keyDown(search, { key: "Enter" });
  }
  expect(screen.queryByTestId("counter-qty-0")).toBeNull();
  arrive();
  await waitFor(() => expect(screen.getByTestId("counter-qty-1")).toBeTruthy());
});
