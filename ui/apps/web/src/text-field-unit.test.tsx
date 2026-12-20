import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TextField } from "../../../packages/core-ui/src/ui";

afterEach(() => {
  cleanup();
  stored.mockClear();
});

const stored = vi.fn();
function Field({ unit }: { unit?: "rial" | "toman" }) {
  const [v, setV] = useState("");
  const change = (next: string) => {
    stored(next);
    setV(next);
  };
  return <TextField label="Amount" value={v} onChange={change} inputMode="decimal" fieldUnit={unit} />;
}
const last = () => stored.mock.calls.at(-1)?.[0];

function typeAndLeave(container: HTMLElement, text: string) {
  const input = container.querySelector("input") as HTMLInputElement;
  act(() => input.focus());
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
}

/** TextField must hand fieldUnit to the number input (rial/toman word conversion). */
describe("TextField fieldUnit", () => {
  it("a toman amount typed into a rial field is stored x10", () => {
    const { container } = render(<Field unit="rial" />);
    typeAndLeave(container, "5000 تومان");
    expect(last()).toBe("50000");
  });
  it("without fieldUnit the unit word is left alone", () => {
    const { container } = render(<Field />);
    typeAndLeave(container, "5000 تومان");
    expect(last()).not.toBe("50000");
  });
});
