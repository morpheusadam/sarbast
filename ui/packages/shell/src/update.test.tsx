import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { DesktopUpdateCard } from "./update";

const w = globalThis as { __SARBAST_DESKTOP__?: unknown };
afterEach(() => {
  cleanup();
  delete w.__SARBAST_DESKTOP__;
});

function show(answers: Record<string, () => Promise<unknown>>) {
  const invoke = vi.fn((command: string) => answers[command]?.() ?? Promise.reject(new Error(command)));
  w.__SARBAST_DESKTOP__ = { invoke, listen: async () => () => {} };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DesktopUpdateCard />
    </QueryClientProvider>,
  );
  return invoke;
}
const newer = async () => ({ version: "9.9.9", current: "0.4.0", notes: null });

it("asks, installs on yes and says so when it fails", async () => {
  const invoke = show({ update_check: newer, update_install: () => Promise.reject(new Error("offline")) });
  fireEvent.click(await screen.findByTestId("desktop-update-install"));
  expect(invoke).not.toHaveBeenCalledWith("update_install");
  fireEvent.click(await screen.findByTestId("desktop-update-confirm"));
  expect(invoke).toHaveBeenCalledWith("update_install");
  // it can be tried again
  await waitFor(() => expect(screen.getByTestId("desktop-update-install")).toBeTruthy());
});

it("goes away on later, without installing", async () => {
  const invoke = show({ update_check: newer });
  const card = await screen.findByTestId("desktop-update");
  fireEvent.click(card.querySelectorAll("button")[0] as HTMLElement);
  expect(screen.queryByTestId("desktop-update")).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith("update_install");
});

it("stays quiet when there is no internet or nothing newer", async () => {
  const invoke = show({ update_check: () => Promise.reject(new Error("offline")) });
  await waitFor(() => expect(invoke).toHaveBeenCalled());
  expect(screen.queryByTestId("desktop-update")).toBeNull();
});
