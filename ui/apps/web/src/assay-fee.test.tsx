import { setAppLocale } from "@sarbast/i18n";
import { MockTransport } from "@sarbast/mock-backend";
import { App, usePrefs } from "@sarbast/shell";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { modules } from "./composition";

afterEach(() => {
  cleanup();
  act(() => {
    setAppLocale("fa");
    usePrefs.getState().setModuleEnabled("gold", true);
  });
});

/** FLOW-1.1: a lab fee on the assay result needs a cash box, and a bad fee blocks the save. */
describe("assay result: lab fee", () => {
  it("blocks a fee without a box, then saves once a box is chosen", async () => {
    const transport = new MockTransport({ latencyMs: 0 });
    const party = await transport.call("core.party.create", {
      name: "Assay cust",
      kind: "customer",
      phone: "",
      email: "",
    });
    if (!party.ok) throw new Error("party");
    render(<App transport={transport} modules={modules} history="memory" initialPath="/gold/assay" />);
    fireEvent.click(await screen.findByTestId("assay-party"));
    const picks = await screen.findAllByRole("option");
    fireEvent.click(picks.find((o) => (o.textContent ?? "").includes("Assay cust")) ?? picks[0]!);
    fireEvent.change(await screen.findByTestId("assay-weight"), { target: { value: "10" } });
    fireEvent.change(screen.getByTestId("assay-claimed"), { target: { value: "750" } });
    fireEvent.click(screen.getByTestId("assay-receive"));
    const table = await screen.findByTestId("assay-table");
    const row = await waitFor(() => {
      const r = Array.from(table.querySelectorAll("tr")).find((x) => (x.textContent ?? "").includes("AS-0001"));
      if (!r) throw new Error("row:" + (table.textContent ?? "").slice(0, 200));
      return r;
    });
    fireEvent.click(row.querySelector("button")!);
    fireEvent.change(await screen.findByTestId("assay-purity"), { target: { value: "741.2" } });
    fireEvent.change(screen.getByTestId("assay-fee"), { target: { value: "-5" } });
    const dialog = screen.getByTestId("assay-result-dialog");
    fireEvent.click(dialog.querySelector('button[type="submit"]')!);
    // a non-positive fee blocks the save: the dialog stays open
    expect(screen.queryByTestId("assay-result-dialog")).not.toBeNull();
    fireEvent.change(screen.getByTestId("assay-fee"), { target: { value: "5000" } });
    fireEvent.click(dialog.querySelector('button[type="submit"]')!);
    // a fee with no cash box blocks the save too
    expect(screen.queryByTestId("assay-result-dialog")).not.toBeNull();
    fireEvent.click(screen.getByTestId("assay-fee-account"));
    const boxes = await screen.findAllByRole("option");
    fireEvent.click(boxes[boxes.length - 1]!);
    fireEvent.click(dialog.querySelector('button[type="submit"]')!);
    await waitFor(() => expect(screen.queryByTestId("assay-result-dialog")).toBeNull());
  });
});
