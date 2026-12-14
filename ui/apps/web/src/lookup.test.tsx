import { Lookup, type LookupOption } from "@sarbast/ui-kit";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

const OPTIONS: LookupOption[] = [
  { id: "a", label: "Alpha", cells: ["Alpha"] },
  { id: "b", label: "Beta", cells: ["Beta"] },
  { id: "c", label: "Gamma", cells: ["Gamma"] },
];

function Harness({ onNext }: { onNext: () => void }) {
  const [value, setValue] = useState("");
  return (
    <div>
      <Lookup
        options={OPTIONS}
        columns={[{ label: "Name" }]}
        value={value}
        onSelect={setValue}
        onNext={onNext}
        label="Item"
        empty="none"
        testId="lk"
      />
      <output data-testid="chosen">{value}</output>
    </div>
  );
}

/** Exam rows 100 and 132: a lookup commits with the keyboard and with a click, then moves on. */
describe("Lookup", () => {
  it("commits the highlighted row with ArrowDown and Enter, then moves on", () => {
    const next = vi.fn();
    render(<Harness onNext={next} />);
    const input = screen.getByTestId("lk");
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByTestId("chosen").textContent).toBe("b");
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("commits a typed match with Enter", () => {
    render(<Harness onNext={() => undefined} />);
    const input = screen.getByTestId("lk");
    fireEvent.change(input, { target: { value: "gam" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByTestId("chosen").textContent).toBe("c");
  });

  it("commits a clicked row and keeps the press from reaching an outside-press listener", () => {
    const next = vi.fn();
    const outside = vi.fn();
    document.addEventListener("pointerdown", outside);
    render(<Harness onNext={next} />);
    const input = screen.getByTestId("lk");
    fireEvent.click(input);
    const row = screen.getAllByRole("option")[2] as HTMLElement;
    fireEvent.pointerDown(row);
    fireEvent.mouseDown(row);
    fireEvent.click(row);
    document.removeEventListener("pointerdown", outside);
    expect(screen.getByTestId("chosen").textContent).toBe("c");
    expect(next).toHaveBeenCalledTimes(1);
    expect(outside).not.toHaveBeenCalled();
  });
});
