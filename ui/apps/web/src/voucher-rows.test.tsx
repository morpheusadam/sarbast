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
/** Exam row 79: adding several lines quickly must keep the description of every line, the first included. */
describe("voucher lines", () => {
  it("keeps the description of each row when rows are added one after another", async () => {
    render(<App transport={new MockTransport({ latencyMs: 0 })} modules={modules} history="memory" />);
    await screen.findByTestId("home-open-docs");
    const link = document.querySelector<HTMLAnchorElement>('a[href="/gold/vouchers"]');
    expect(link).toBeTruthy();
    fireEvent.click(link as HTMLAnchorElement);
    await screen.findByTestId("gold-vouchers");
    const kind = (await screen.findByTestId("voucher-kind")) as HTMLSelectElement;
    fireEvent.change(kind, { target: { value: "note" } });
    for (const text of ["first row", "second row", "third row"]) {
      const note = (await screen.findByTestId("voucher-note")) as HTMLInputElement;
      fireEvent.change(note, { target: { value: text } });
      fireEvent.click(screen.getByTestId("voucher-add"));
      await waitFor(() => expect(screen.getByTestId("voucher-lines").textContent).toContain(text));
    }
    const rows = screen.getByTestId("voucher-lines").textContent ?? "";
    for (const text of ["first row", "second row", "third row"]) expect(rows).toContain(text);
    expect(screen.getByTestId("voucher-lines").querySelectorAll("li").length).toBe(3);
  });
});
