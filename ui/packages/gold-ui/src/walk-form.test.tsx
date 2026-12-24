import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { walkForm } from "./ui";

afterEach(cleanup);

function setup() {
  const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
  render(
    <form onSubmit={onSubmit} onKeyDown={walkForm} noValidate>
      <input data-testid="a" />
      <textarea data-testid="note" />
      <input type="checkbox" data-testid="tick" />
      <input data-testid="b" />
      <button type="button" data-testid="btn">
        go
      </button>
    </form>,
  );
  return onSubmit;
}

describe("walkForm grid keys", () => {
  it("Enter moves forward and submits from the last field", () => {
    const onSubmit = setup();
    screen.getByTestId("a").focus();
    fireEvent.keyDown(screen.getByTestId("a"), { key: "Enter" });
    expect(document.activeElement).toBe(screen.getByTestId("tick"));
    screen.getByTestId("b").focus();
    fireEvent.keyDown(screen.getByTestId("b"), { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("Shift+Enter goes back one field", () => {
    setup();
    screen.getByTestId("b").focus();
    fireEvent.keyDown(screen.getByTestId("b"), { key: "Enter", shiftKey: true });
    expect(document.activeElement).toBe(screen.getByTestId("tick"));
  });

  it("Ctrl+Enter submits from anywhere, even a textarea", () => {
    const onSubmit = setup();
    screen.getByTestId("note").focus();
    fireEvent.keyDown(screen.getByTestId("note"), { key: "Enter", ctrlKey: true });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("plain Enter in a textarea, a checkbox or a button keeps its own meaning", () => {
    const onSubmit = setup();
    for (const id of ["note", "tick", "btn"]) {
      screen.getByTestId(id).focus();
      const proceed = fireEvent.keyDown(screen.getByTestId(id), { key: "Enter" });
      expect(proceed).toBe(true);
      expect(document.activeElement).toBe(screen.getByTestId(id));
    }
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
