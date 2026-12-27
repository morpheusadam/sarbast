import { setAppLocale, translate } from "@sarbast/i18n";
import { MockTransport } from "@sarbast/mock-backend";
import { App } from "@sarbast/shell";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { modules } from "./composition";

afterEach(() => {
  cleanup();
  act(() => setAppLocale("fa"));
});

function open(path: string) {
  render(<App transport={new MockTransport({ latencyMs: 0 })} modules={modules} history="memory" initialPath={path} />);
}

async function openPalette(): Promise<HTMLInputElement> {
  await screen.findByTestId("quick-create");
  fireEvent.keyDown(window, { key: "k", code: "KeyK", ctrlKey: true });
  return (await screen.findByTestId("palette-input")) as HTMLInputElement;
}

describe("palette quick entry (G-C118/G-C119)", () => {
  it.each([
    ["core.action.receive", "payment-dialog"],
    ["core.action.new_contact", "contact-dialog"],
    ["core.action.new_journal", "quick-journal"],
  ])("opens %s as a dialog in place and Esc returns to the palette", async (key, testId) => {
    open("/");
    const input = await openPalette();
    fireEvent.change(input, { target: { value: translate(key as never, "fa") } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(await screen.findByTestId(testId)).toBeTruthy();
    expect(screen.queryByTestId("palette-input")).toBeNull();
    fireEvent.keyDown(screen.getByTestId(testId), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId(testId)).toBeNull());
    expect(await screen.findByTestId("palette-input")).toBeTruthy();
  });
  it("opens the new item sheet from the palette", async () => {
    open("/");
    const input = await openPalette();
    fireEvent.change(input, { target: { value: translate("core.action.new_item", "fa") } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(await screen.findByText(translate("core.item.new", "fa"))).toBeTruthy();
  });
});

describe("reports hub (FLOW-8.2/8.4)", () => {
  it("never prints undefined, in rows or in the search text", async () => {
    open("/reports");
    await screen.findByTestId("report-link-profit_loss");
    expect(document.body.textContent ?? "").not.toContain("undefined");
    fireEvent.change(await screen.findByPlaceholderText(new RegExp(translate("core.report.search", "fa"))), {
      target: { value: "undefined" },
    });
    await waitFor(() => expect(screen.queryByTestId("report-link-profit_loss")).toBeNull());
    expect(document.querySelectorAll('[data-testid^="report-link-"]').length).toBe(0);
  });
});
