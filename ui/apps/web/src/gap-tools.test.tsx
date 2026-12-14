import { setAppLocale } from "@sarbast/i18n";
import { MockTransport } from "@sarbast/mock-backend";
import { App } from "@sarbast/shell";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { modules } from "./composition";

afterEach(() => {
  cleanup();
  act(() => setAppLocale("fa"));
});

function open(path: string) {
  render(<App transport={new MockTransport({ latencyMs: 0 })} modules={modules} history="memory" initialPath={path} />);
}

describe("gap tools", () => {
  it("shows a Jalali month with Gregorian and Hijri days", async () => {
    open("/calendar");
    await screen.findByTestId("calendar-screen");
    expect((await screen.findByTestId("calendar-grid")).children.length).toBeGreaterThanOrEqual(29);
    fireEvent.click(screen.getByTestId("calendar-next"));
    expect(screen.getByTestId("calendar-grid")).toBeTruthy();
  });
  it("checks a scanned barcode and builds an EAN-13", async () => {
    open("/barcode-manager");
    const scan = await screen.findByTestId("barcode-scan");
    fireEvent.change(scan, { target: { value: "4006381333931" } });
    expect((await screen.findByTestId("barcode-result")).dataset.valid).toBe("true");
    fireEvent.change(screen.getByTestId("barcode-ean"), { target: { value: "400638133393" } });
    expect((await screen.findByTestId("barcode-ean-full")).textContent).toBe("4006381333931");
  });
  it("opens the webcam window", async () => {
    open("/webcam");
    expect(await screen.findByTestId("webcam-start")).toBeTruthy();
  });
  it("opens the rates window and resets widgets", async () => {
    open("/currency-rates");
    expect(await screen.findByTestId("currency-rates-screen")).toBeTruthy();
    cleanup();
    open("/widgets-reset");
    expect(await screen.findByTestId("home-open-docs")).toBeTruthy();
  });
});
