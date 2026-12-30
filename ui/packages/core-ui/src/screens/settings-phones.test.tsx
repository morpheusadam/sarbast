import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PhonesPanel } from "./settings-phones";

const me = vi.hoisted(() => ({ roles: ["owner"] }));
vi.mock("../lib", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useCoreQuery: () => ({ data: me }),
}));
const w = globalThis as { __SARBAST_DESKTOP__?: unknown };
afterEach(() => {
  cleanup();
  me.roles = ["owner"];
  delete w.__SARBAST_DESKTOP__;
});

function show() {
  const s = { on: false, port: 8743, addresses: ["192.168.1.5"], phones: [] as unknown[] };
  const invoke = vi.fn(async (command: string, args?: { on?: boolean }) => {
    if (command === "phones_set") s.on = args?.on === true;
    if (command === "phones_link") return { url: "https://192.168.1.5:8743/pair/x", picture: "<svg/>" };
    if (command === "phones_forget") s.phones = [];
    return { ...s };
  });
  w.__SARBAST_DESKTOP__ = { invoke, listen: async () => () => {} };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PhonesPanel />
    </QueryClientProvider>,
  );
  return { s, invoke };
}

it("is off at first, shows a code when asked, sees the phone arrive and removes it", async () => {
  const { s, invoke } = show();
  fireEvent.click(await screen.findByTestId("phones-on"));
  fireEvent.click(await screen.findByTestId("phones-connect"));
  await screen.findByTestId("phones-code");
  expect(invoke).toHaveBeenCalledWith("phones_link", { address: "192.168.1.5" });
  s.phones = [{ id: "a", name: "Android", added: 1 }];
  await screen.findByTestId("phones-arrived", {}, { timeout: 4000 });
  expect(screen.queryByTestId("phones-code")).toBeNull();
  fireEvent.click(screen.getByTestId("phones-list").querySelector("button") as HTMLElement);
  await waitFor(() => expect(screen.queryByTestId("phones-list")).toBeNull());
  expect(invoke).toHaveBeenCalledWith("phones_forget", { id: "a" });
});

it("is only for the owner and the manager", () => {
  me.roles = ["shop.seller"];
  const { invoke } = show();
  expect(screen.queryByTestId("phones")).toBeNull();
  expect(invoke).not.toHaveBeenCalled();
});
