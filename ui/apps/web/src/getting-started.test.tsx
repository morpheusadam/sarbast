import { setAppLocale } from "@sarbast/i18n";
import { MockTransport } from "@sarbast/mock-backend";
import { App } from "@sarbast/shell";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { modules } from "./composition";

/** The first render in a cold test run loads the whole app: give it room. */
const SLOW = { timeout: 8000 };

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
  act(() => setAppLocale("fa"));
});

function open(fresh: boolean, path = "/dashboard") {
  render(
    <App
      transport={new MockTransport({ latencyMs: 0, fresh })}
      modules={modules}
      history="memory"
      initialPath={path}
    />,
  );
}

describe("first day checklist", () => {
  it("shows what is still missing and reads each step as done or to do", async () => {
    open(true);
    const card = await screen.findByTestId("start-card", {}, SLOW);
    expect(card).toBeTruthy();
    expect(screen.getByTestId("start-progress").textContent).toMatch(/[3۳].+[5۵]/);
    const steps = screen.getByTestId("getting-started");
    expect(steps.tagName).toBe("OL");
    expect(screen.getByTestId("start-step-contact").getAttribute("data-done")).toBe("true");
    expect(screen.getByTestId("start-step-rates").getAttribute("data-done")).toBe("false");
    expect(screen.getByTestId("start-step-rates").querySelector("a")?.getAttribute("aria-current")).toBe("step");
    // done state is also text for screen readers, not colour alone
    expect(screen.getByTestId("start-step-contact").querySelector(".sr-only")).toBeTruthy();
  });

  it("hides on request and stays hidden", async () => {
    open(true);
    fireEvent.click(await screen.findByTestId("start-hide", {}, SLOW));
    expect(screen.queryByTestId("start-card")).toBeNull();
    expect(localStorage.getItem("sarbast.pref.start.dismissed")).toBe("true");
    cleanup();
    open(true);
    await screen.findByTestId("dashboard", {}, SLOW);
    await new Promise((res) => setTimeout(res, 80));
    expect(screen.queryByTestId("start-card")).toBeNull();
  });

  it("is gone once every step is done", async () => {
    open(false);
    await screen.findByTestId("dashboard", {}, SLOW);
    await new Promise((res) => setTimeout(res, 120));
    expect(screen.queryByTestId("start-card")).toBeNull();
  });
});
