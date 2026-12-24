import { spawnSync } from "node:child_process";
import { setAppLocale } from "@sarbast/i18n";
import { MockTransport } from "@sarbast/mock-backend";
import { App, usePrefs } from "@sarbast/shell";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { modules } from "./composition";

const SLOW = { timeout: 8000 };

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
  usePrefs.setState({ seenChangelog: "", classicLayout: false });
  act(() => setAppLocale("fa"));
});

function open() {
  render(
    <App transport={new MockTransport({ latencyMs: 0 })} modules={modules} history="memory" initialPath="/dashboard" />,
  );
}

describe("what changed panel (D22)", () => {
  it("shows once per new version and stays hidden after it is dismissed", async () => {
    open();
    const toast = await screen.findByTestId("whats-new-toast", {}, SLOW);
    expect(toast).toBeTruthy();
    fireEvent.click(toast.querySelector("button:last-of-type") as HTMLElement);
    expect(screen.queryByTestId("whats-new-toast")).toBeNull();
    expect(usePrefs.getState().seenChangelog).not.toBe("");
  });

  it("opens the notes from the toast", async () => {
    open();
    const toast = await screen.findByTestId("whats-new-toast", {}, SLOW);
    fireEvent.click(toast.querySelector("button") as HTMLElement);
    expect(await screen.findByTestId("whats-new-dialog")).toBeTruthy();
  });

  it("generated changelog matches docs/STATUS.md", () => {
    const run = spawnSync("node", ["scripts/gen-changelog.mjs", "--check"], { cwd: `${__dirname}/../../../..` });
    expect(run.status).toBe(0);
  });
});

describe("classic layout option (D22)", () => {
  it("is off by default and flips the document marker", async () => {
    open();
    await screen.findByTestId("whats-new-toast", {}, SLOW);
    expect(document.documentElement.dataset.ui).toBe("current");
    act(() => usePrefs.getState().setClassicLayout(true));
    expect(document.documentElement.dataset.ui).toBe("classic");
  });
});
