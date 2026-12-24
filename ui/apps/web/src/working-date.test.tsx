import { setAppLocale } from "@sarbast/i18n";
import { MockTransport } from "@sarbast/mock-backend";
import { App } from "@sarbast/shell";
import { setWorkingDate } from "@sarbast/ui-kit";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { modules } from "./composition";

afterEach(() => {
  cleanup();
  act(() => {
    setWorkingDate(null);
    setAppLocale("fa");
  });
});

/** Exam row 6: the status bar date opens a session working date, flagged while it differs from the business date. */
describe("session working date", () => {
  it("is set from the status bar, warns while it differs and resets", async () => {
    render(<App transport={new MockTransport({ latencyMs: 0 })} modules={modules} history="memory" />);
    const button = await screen.findByTestId("working-date-button", {}, { timeout: 15000 });
    expect(button.getAttribute("data-differs")).toBe("false");
    act(() => setWorkingDate("2001-02-03"));
    await waitFor(() => expect(screen.getByTestId("working-date-button").getAttribute("data-differs")).toBe("true"));
    fireEvent.click(screen.getByTestId("working-date-button"));
    fireEvent.click(await screen.findByTestId("working-date-reset"));
    await waitFor(() => expect(screen.getByTestId("working-date-button").getAttribute("data-differs")).toBe("false"));
  });
});
