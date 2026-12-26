import { isoDate } from "@sarbast/client-core";
import { setAppLocale } from "@sarbast/i18n";
import { MockTransport } from "@sarbast/mock-backend";
import { App } from "@sarbast/shell";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { copyAsNewJournal, takeJournalSeed } from "../../../packages/core-ui/src/screens/journal-copy";
import { modules } from "./composition";

afterEach(() => {
  cleanup();
  act(() => setAppLocale("fa"));
});

/** Exam row 146: a posted journal entry can be copied into a new manual journal. */
describe("copy a journal entry", () => {
  it("hands the entry over once", () => {
    copyAsNewJournal({
      id: "e1",
      number: "J-1",
      date: isoDate("2026-12-01"),
      memo: "rent",
      state: "posted",
      lines: [],
    });
    expect(takeJournalSeed()?.memo).toBe("rent");
    expect(takeJournalSeed()).toBeNull();
  });

  it("fills the memo of the new journal form", async () => {
    copyAsNewJournal({
      id: "e1",
      number: "J-1",
      date: isoDate("2026-12-01"),
      memo: "copied rent",
      state: "posted",
      lines: [],
    });
    render(
      <App transport={new MockTransport({ latencyMs: 0, edition: "general" })} modules={modules} history="memory" />,
    );
    await screen.findByTestId("home-open-docs", {}, { timeout: 15000 });
    fireEvent.click(document.querySelector<HTMLAnchorElement>('a[href="/journal"]') as HTMLAnchorElement);
    await waitFor(() => {
      fireEvent.keyDown(document.body, { code: "KeyN", key: "n", altKey: true });
      expect(screen.queryByTestId("journal-account-1")).toBeTruthy();
    });
    await waitFor(() => expect(screen.getByDisplayValue("copied rent")).toBeTruthy());
  });
});
