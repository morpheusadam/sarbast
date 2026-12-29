import { setAppLocale } from "@sarbast/i18n";
import { MockTransport } from "@sarbast/mock-backend";
import { App, usePrefs } from "@sarbast/shell";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { modules } from "./composition";
afterEach(() => {
  cleanup();
  act(() => {
    setAppLocale("fa");
    usePrefs.getState().setModuleEnabled("gold", true);
  });
});
/** Exam row 97: a forward deal is registered with a due date, listed, then settled; nothing posts. */
describe("commitment register", () => {
  it("registers a forward buy and settles it", async () => {
    render(
      <App
        transport={new MockTransport({ latencyMs: 0 })}
        modules={modules}
        history="memory"
        initialPath="/gold/commitments"
      />,
    );
    fireEvent.click(await screen.findByTestId("commitment-add"));
    fireEvent.click(await screen.findByTestId("commitment-party"));
    // the dialog's currency select is native, so its options are skipped
    const row = await waitFor(() => {
      const found = screen.getAllByRole("option").find((o) => !o.closest("select"));
      if (!found) throw new Error("the people are not listed yet");
      return found;
    });
    fireEvent.pointerDown(row);
    fireEvent.mouseDown(row);
    fireEvent.click(row);
    fireEvent.change(screen.getByTestId("commitment-weight"), { target: { value: "30" } });
    fireEvent.change(screen.getByTestId("commitment-rate"), { target: { value: "104000" } });
    fireEvent.click(within(screen.getByTestId("commitment-dialog")).getByText("امروز"));
    fireEvent.click(screen.getByTestId("commitment-dialog").querySelector('button[type="submit"]') as HTMLElement);
    await waitFor(() => expect(screen.queryByTestId("commitment-settle")).toBeTruthy());
    fireEvent.click(await screen.findByTestId("commitment-settle"));
    const dialog = await screen.findByTestId("commitment-settle-dialog");
    fireEvent.click(dialog.querySelector('button[type="submit"]') as HTMLElement);
    await screen.findByTestId("commitment-reopen");
  });
});
