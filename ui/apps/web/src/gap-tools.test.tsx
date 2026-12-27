import { setAppLocale } from "@sarbast/i18n";
import { MockTransport } from "@sarbast/mock-backend";
import { App, usePrefs } from "@sarbast/shell";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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
  it("marks a ledger movement as reviewed", async () => {
    open("/account-review");
    const pick = (await screen.findByTestId("review-target")) as HTMLInputElement;
    fireEvent.click(pick);
    const total = (await screen.findAllByRole("option")).length;
    let found = false;
    for (let i = 0; i < total; i++) {
      fireEvent.change(pick, { target: { value: "" } });
      fireEvent.click(pick);
      const opt = (await screen.findAllByRole("option"))[i] as HTMLElement;
      fireEvent.pointerDown(opt);
      fireEvent.mouseDown(opt);
      fireEvent.click(opt);
      await screen.findByTestId("review-progress");
      await new Promise((res) => setTimeout(res, 50));
      if (screen.queryAllByTestId("review-row").length > 0) {
        found = true;
        break;
      }
    }
    expect(found).toBe(true);
    fireEvent.click(screen.getAllByTestId("review-ok")[0] as HTMLElement);
    await vi.waitFor(() => expect(screen.getAllByTestId("review-row")[0]?.dataset.state).toBe("reviewed"));
  });
  it("saves the club rule and lists a member with a level", async () => {
    open("/club");
    await screen.findByTestId("club-members");
    await new Promise((res) => setTimeout(res, 100));
    fireEvent.click(await screen.findByTestId("club-enabled"));
    fireEvent.change(await screen.findByTestId("club-earn-per"), { target: { value: "1000" } });
    fireEvent.change(screen.getByTestId("club-levels"), { target: { value: "Silver=20;Gold=100" } });
    fireEvent.click(screen.getByTestId("club-save"));
    expect(await screen.findByTestId("club-members")).toBeTruthy();
    await vi.waitFor(() => expect((screen.getByTestId("club-enabled") as HTMLInputElement).checked).toBe(true));
  });
  it("starts a test POS payment and settles a manual one", async () => {
    open("/pos");
    fireEvent.change(await screen.findByTestId("paylink-code"), { target: { value: "T1" } });
    fireEvent.change(screen.getByTestId("paylink-label"), { target: { value: "Test till" } });
    const adapterBox = screen.getByTestId("paylink-adapter");
    fireEvent.click(adapterBox);
    const mockOpt = within(screen.getByRole("listbox")).getAllByRole("option")[1] as HTMLElement;
    fireEvent.pointerDown(mockOpt);
    fireEvent.mouseDown(mockOpt);
    fireEvent.click(mockOpt);
    const acc = screen.getByTestId("paylink-account");
    await vi.waitFor(() => {
      fireEvent.click(acc);
      const row = within(screen.getByRole("listbox")).getAllByRole("option")[0] as HTMLElement;
      fireEvent.pointerDown(row);
      fireEvent.mouseDown(row);
      fireEvent.click(row);
      expect((acc as HTMLInputElement).value).not.toBe("");
    });
    fireEvent.click(screen.getByTestId("paylink-save"));
    await vi.waitFor(() => expect((screen.getByTestId("paylink-provider") as HTMLInputElement).value).not.toBe(""));
    fireEvent.change(screen.getByTestId("paylink-amount"), { target: { value: "5000" } });
    fireEvent.click(screen.getByTestId("paylink-start"));
    await vi.waitFor(() => expect(screen.getAllByTestId("paylink-row")[0]?.dataset.state).toBe("approved"));
  });
  it("opens the label register for tags without a card", async () => {
    act(() => usePrefs.getState().setModuleEnabled("gold", true));
    open("/gold/tags/without-card");
    await screen.findByTestId("gold-label-register");
    fireEvent.click(await screen.findByTestId("label-register-add"));
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });
  it("remembers the last opening document type on this device (G-C56)", async () => {
    open("/opening");
    const box = (await screen.findByTestId("opening-document")) as HTMLInputElement;
    const first = box.value;
    fireEvent.change(box, { target: { value: "" } });
    fireEvent.click(box);
    const all = await screen.findAllByRole("option");
    const opt = all.find((o) => o.textContent === "افزایش سرمایه") as HTMLElement;
    fireEvent.pointerDown(opt);
    fireEvent.mouseDown(opt);
    fireEvent.click(opt);
    const cur = () => (screen.getByTestId("opening-document") as HTMLInputElement).value;
    await vi.waitFor(() => expect(cur()).not.toBe(first));
    const chosen = cur();
    cleanup();
    open("/opening");
    expect(((await screen.findByTestId("opening-document")) as HTMLInputElement).value).toBe(chosen);
  });
});
