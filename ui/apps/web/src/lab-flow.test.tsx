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

/** Exam row 87: the three lab pages point at each other in order. */
describe("lab flow strip", () => {
  it("links the voucher, the melt send and the conditional receipt", async () => {
    render(<App transport={new MockTransport({ latencyMs: 0 })} modules={modules} history="memory" />);
    await screen.findByTestId("home-open-docs", {}, { timeout: 15000 });
    fireEvent.click(document.querySelector<HTMLAnchorElement>('a[href="/gold/vouchers"]') as HTMLAnchorElement);
    await screen.findByTestId("gold-vouchers");
    expect(screen.getByTestId("lab-flow-voucher").getAttribute("aria-current")).toBe("step");
    fireEvent.click(screen.getByTestId("lab-flow-send"));
    await screen.findByTestId("gold-conversion");
    expect(screen.getByTestId("lab-flow-send").getAttribute("aria-current")).toBe("step");
    fireEvent.click(screen.getByTestId("lab-flow-receive"));
    await screen.findByTestId("gold-assay");
    expect(screen.getByTestId("lab-flow-receive").getAttribute("aria-current")).toBe("step");
  });
});

/** Exam row 116: a sample moves metal from the melt account to the sample account in one step. */
describe("sample from the melt", () => {
  it("posts a return on the melt and a send on the sample account", async () => {
    render(<App transport={new MockTransport({ latencyMs: 0 })} modules={modules} history="memory" />);
    await screen.findByTestId("home-open-docs", {}, { timeout: 15000 });
    fireEvent.click(document.querySelector<HTMLAnchorElement>('a[href="/gold/conversion"]') as HTMLAnchorElement);
    await screen.findByTestId("gold-conversion");
    fireEvent.click(screen.getByTestId("conversion-add"));
    fireEvent.change(await screen.findByTestId("conversion-kind"), { target: { value: "sample" } });
    expect(screen.queryByTestId("conversion-account")).toBeNull();
    fireEvent.change(screen.getByTestId("conversion-weight"), { target: { value: "0.040" } });
    fireEvent.change(screen.getByTestId("conversion-purity"), { target: { value: "750" } });
    fireEvent.submit(screen.getByTestId("conversion-dialog").querySelector("form") ?? screen.getByTestId("conversion-dialog"));
    await waitFor(() => expect(screen.queryByTestId("conversion-dialog")).toBeNull(), { timeout: 10000 });
    const lines = screen.getByTestId("conversion-lines").textContent ?? "";
    expect(lines).toContain("0.040");
  });
});
