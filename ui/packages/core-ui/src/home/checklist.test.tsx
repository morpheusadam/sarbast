import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChecklistWidget } from "./checklist";

const KEY = "sarbast.home.checklist";

function add(text: string) {
  const input = screen.getByTestId("checklist-input");
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
}

beforeEach(() => window.localStorage.removeItem(KEY));
afterEach(cleanup);

describe("ChecklistWidget", () => {
  it("shows the empty state, then adds an item on Enter", () => {
    render(<ChecklistWidget />);
    expect(screen.getByTestId("widget-checklist")).toBeTruthy();
    expect(screen.getByTestId("checklist-empty")).toBeTruthy();
    add("Call the bank");
    expect(screen.getAllByTestId("checklist-item")).toHaveLength(1);
    expect(screen.getByTestId("checklist-text").textContent).toBe("Call the bank");
    expect((screen.getByTestId("checklist-input") as HTMLInputElement).value).toBe("");
  });

  it("ignores blank input", () => {
    render(<ChecklistWidget />);
    add("   ");
    expect(screen.queryAllByTestId("checklist-item")).toHaveLength(0);
  });

  it("ticking strikes the text through", () => {
    render(<ChecklistWidget />);
    add("Pay rent");
    fireEvent.click(screen.getByRole("checkbox"));
    expect(screen.getByTestId("checklist-text").className).toContain("line-through");
  });

  it("edits in place: Enter saves, Esc cancels", () => {
    render(<ChecklistWidget />);
    add("Old");
    fireEvent.click(screen.getByTestId("checklist-edit"));
    let input = screen.getByTestId("checklist-edit-input");
    fireEvent.change(input, { target: { value: "New" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByTestId("checklist-text").textContent).toBe("New");

    fireEvent.click(screen.getByTestId("checklist-edit"));
    input = screen.getByTestId("checklist-edit-input");
    fireEvent.change(input, { target: { value: "Discarded" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.getByTestId("checklist-text").textContent).toBe("New");
  });

  it("deletes an item", () => {
    render(<ChecklistWidget />);
    add("A");
    add("B");
    const rows = screen.getAllByTestId("checklist-item");
    fireEvent.click(within(rows[0]!).getByTestId("checklist-delete"));
    expect(screen.getAllByTestId("checklist-item")).toHaveLength(1);
  });

  it("persists across remount", () => {
    const first = render(<ChecklistWidget />);
    add("Keep me");
    fireEvent.click(screen.getByRole("checkbox"));
    first.unmount();
    render(<ChecklistWidget />);
    expect(screen.getByTestId("checklist-text").textContent).toBe("Keep me");
    expect(screen.getByTestId("checklist-text").className).toContain("line-through");
    expect(JSON.parse(window.localStorage.getItem(KEY) ?? "[]")).toHaveLength(1);
  });
});
