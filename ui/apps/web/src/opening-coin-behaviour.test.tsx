import { setAppLocale } from "@sarbast/i18n";
import { MockTransport } from "@sarbast/mock-backend";
import { App, usePrefs } from "@sarbast/shell";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { modules } from "./composition";

afterEach(() => {
  cleanup();
  act(() => {
    setAppLocale("fa");
    usePrefs.getState().setModuleEnabled("gold", true);
  });
});

const app = (path: string) =>
  render(<App transport={new MockTransport({ latencyMs: 0 })} modules={modules} history="memory" initialPath={path} />);

describe("opening hub and coin row behaviour", () => {
  it("the cheque row's add button leaves the hub for the cheques screen", async () => {
    app("/opening");
    const row = await screen.findByTestId("opening-hub-row-5");
    fireEvent.click(row.querySelector("button")!);
    await waitFor(() => expect(screen.queryByTestId("opening-hub")).toBeNull());
  });

  it("the coin add button opens the coin dialog", async () => {
    app("/gold/coins");
    fireEvent.click(await screen.findByTestId("coin-add"));
    expect(await screen.findByTestId("coin-dialog")).toBeTruthy();
    expect(screen.getByTestId("coin-name")).toBeTruthy();
  });
});

describe("gold opening form examples (G-A10)", () => {
  it("shows an example placeholder on the weight field", async () => {
    app("/gold/opening");
    const weight = (await screen.findByTestId("opening-gold-weight")) as HTMLInputElement;
    expect(weight.placeholder).not.toBe("");
  });
});
