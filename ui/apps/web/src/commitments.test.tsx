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
    render(<App transport={new MockTransport({ latencyMs: 0 })} modules={modules} history="memory" />);
    await screen.findByTestId("home-open-docs");
    const link = document.querySelector<HTMLAnchorElement>('a[href="/gold/commitments"]');
    expect(link).toBeTruthy();
    fireEvent.click(link as HTMLAnchorElement);
    fireEvent.click(await screen.findByTestId("commitment-add"));
    const party = (await screen.findByTestId("commitment-party")) as HTMLSelectElement;
    await waitFor(() => expect(party.options.length).toBeGreaterThan(1));
    fireEvent.change(party, { target: { value: party.options[1]?.value ?? "" } });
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
