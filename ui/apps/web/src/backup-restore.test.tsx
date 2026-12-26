import { setAppLocale } from "@sarbast/i18n";
import { MockTransport } from "@sarbast/mock-backend";
import { App } from "@sarbast/shell";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { modules } from "./composition";

afterEach(() => {
  cleanup();
  act(() => setAppLocale("fa"));
});

/** Exam row 112: a copy the server kept can be restored from its own row, through the same confirmation. */
describe("kept backups", () => {
  it("restores a kept copy from its row", async () => {
    render(
      <App transport={new MockTransport({ latencyMs: 0, edition: "general" })} modules={modules} history="memory" />,
    );
    await screen.findByTestId("home-open-docs", {}, { timeout: 15000 });
    fireEvent.click(document.querySelector<HTMLAnchorElement>('a[href="/settings"]') as HTMLAnchorElement);
    await waitFor(() => {
      const link = document.querySelector<HTMLAnchorElement>('a[href="/settings/backup"]');
      if (link) fireEvent.click(link);
      expect(screen.queryByTestId("backup-files")).toBeTruthy();
    });
    const files = screen.getByTestId("backup-files");
    const button = files.querySelector<HTMLButtonElement>('[data-testid^="backup-restore-"]');
    expect(button).toBeTruthy();
    fireEvent.click(button as HTMLButtonElement);
    await waitFor(() => expect(screen.queryByText(/sarbast-backup-/)).toBeTruthy());
  });

  it("shows the dry-run report and keeps Restore locked until the word is typed", async () => {
    render(
      <App transport={new MockTransport({ latencyMs: 0, edition: "general" })} modules={modules} history="memory" />,
    );
    await screen.findByTestId("home-open-docs", {}, { timeout: 15000 });
    fireEvent.click(document.querySelector<HTMLAnchorElement>('a[href="/settings"]') as HTMLAnchorElement);
    await waitFor(() => {
      const link = document.querySelector<HTMLAnchorElement>('a[href="/settings/backup"]');
      if (link) fireEvent.click(link);
      expect(screen.queryByTestId("backup-files")).toBeTruthy();
    });
    const files = screen.getByTestId("backup-files");
    fireEvent.click(files.querySelector<HTMLButtonElement>('[data-testid^="backup-restore-"]') as HTMLButtonElement);
    await waitFor(() => expect(screen.queryByTestId("restore-checksum")).toBeTruthy());
    const confirm = screen.getByTestId("restore-confirm") as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByTestId("restore-word"), { target: { value: "RESTORE" } });
    await waitFor(() => expect((screen.getByTestId("restore-confirm") as HTMLButtonElement).disabled).toBe(false));
  });
});
