import { Textarea } from "@sarbast/ui-kit";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TransportProvider } from "@sarbast/client-core";
import { FormDialog, TextField } from "./ui";

afterEach(cleanup);

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TransportProvider transport={{} as never}>{ui}</TransportProvider>
    </QueryClientProvider>,
  );

function Digits({ onValue }: { onValue: (v: string) => void }) {
  const [v, setV] = useState("");
  return (
    <TextField
      label="Phone"
      type="tel"
      value={v}
      onChange={(x) => {
        setV(x);
        onValue(x);
      }}
      testId="phone"
    />
  );
}

describe("gold form fields (G-C4, G-C5, G-C63)", () => {
  it("folds Persian and Arabic digits typed in a tel field to ASCII", () => {
    let last = "";
    wrap(<Digits onValue={(x) => (last = x)} />);
    fireEvent.change(screen.getByTestId("phone"), { target: { value: "\u06F0\u06F9\u0661\u0662" } });
    expect(last).toBe("0912");
  });

  it("focuses the first field on open and walks to the next with Enter", async () => {
    wrap(
      <FormDialog open onOpenChange={() => undefined} title="T" submitLabel="Save" onSubmit={() => undefined}>
        <TextField label="One" value="" onChange={() => undefined} testId="f1" />
        <TextField label="Two" value="" onChange={() => undefined} testId="f2" />
      </FormDialog>,
    );
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    });
    expect(document.activeElement).toBe(screen.getByTestId("f1"));
    fireEvent.keyDown(screen.getByTestId("f1"), { key: "Enter" });
    expect(document.activeElement).toBe(screen.getByTestId("f2"));
  });

  it("shows the example as the Textarea placeholder", () => {
    render(<Textarea example="e.g. counted twice" aria-label="note" />);
    expect(screen.getByLabelText("note").getAttribute("placeholder")).toBe("e.g. counted twice");
  });
});
