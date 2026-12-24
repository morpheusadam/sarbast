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
/** Exam row 79: adding several lines quickly must keep the description of every line, the first included. */
describe("voucher lines", () => {
  it("keeps the description of each row when rows are added one after another", async () => {
    render(
      <App
        transport={new MockTransport({ latencyMs: 0 })}
        modules={modules}
        history="memory"
        initialPath="/gold/vouchers"
      />,
    );
    await screen.findByTestId("gold-vouchers");
    const kind = (await screen.findByTestId("voucher-kind")) as HTMLSelectElement;
    fireEvent.change(kind, { target: { value: "note" } });
    for (const text of ["first row", "second row", "third row"]) {
      const note = (await screen.findByTestId("voucher-note")) as HTMLInputElement;
      fireEvent.change(note, { target: { value: text } });
      fireEvent.click(screen.getByTestId("voucher-add"));
      await waitFor(() => expect(screen.getByTestId("voucher-lines").textContent).toContain(text));
    }
    const rows = screen.getByTestId("voucher-lines").textContent ?? "";
    for (const text of ["first row", "second row", "third row"]) expect(rows).toContain(text);
    expect(screen.getByTestId("voucher-lines").querySelectorAll("li").length).toBe(3);
  });
});

/** Exam rows 74, 108, 142: a hawale to a third party can be told in a foreign currency. */
describe("third-party money line", () => {
  it("offers a currency and a base value once a third party is picked", async () => {
    render(
      <App
        transport={new MockTransport({ latencyMs: 0 })}
        modules={modules}
        history="memory"
        initialPath="/gold/vouchers"
      />,
    );
    await screen.findByTestId("gold-vouchers");
    fireEvent.change(await screen.findByTestId("voucher-kind"), { target: { value: "money_in" } });
    expect(screen.queryByTestId("voucher-third-unit")).toBeNull();
    const third = (await screen.findByTestId("voucher-third")) as HTMLSelectElement;
    const pick = Array.from(third.options).find((o) => o.value);
    expect(pick).toBeTruthy();
    fireEvent.change(third, { target: { value: (pick as HTMLOptionElement).value } });
    const unit = (await screen.findByTestId("voucher-third-unit")) as HTMLSelectElement;
    expect(Array.from(unit.options).map((o) => o.value)).toContain("USD");
    expect(screen.queryByTestId("voucher-third-base")).toBeNull();
    fireEvent.change(unit, { target: { value: "USD" } });
    expect(await screen.findByTestId("voucher-third-base")).toBeTruthy();
  });
});

describe("rate in a foreign currency", () => {
  it("asks for the exchange rate once the price currency is not the base", async () => {
    render(
      <App
        transport={new MockTransport({ latencyMs: 0 })}
        modules={modules}
        history="memory"
        initialPath="/gold/vouchers"
      />,
    );
    await screen.findByTestId("gold-vouchers");
    fireEvent.change(await screen.findByTestId("voucher-kind"), { target: { value: "to_weight" } });
    expect(screen.queryByTestId("voucher-rate-fx")).toBeNull();
    fireEvent.change(await screen.findByTestId("voucher-rate-unit"), { target: { value: "USD" } });
    expect(await screen.findByTestId("voucher-rate-fx")).toBeTruthy();
  });
});

/** Exam row 76: the wage can be told in grams or as a percent of the weight. */
describe("wage mode", () => {
  it("offers money, percent and grams for a gold line", async () => {
    render(
      <App
        transport={new MockTransport({ latencyMs: 0 })}
        modules={modules}
        history="memory"
        initialPath="/gold/vouchers"
      />,
    );
    await screen.findByTestId("gold-vouchers");
    fireEvent.change(await screen.findByTestId("voucher-kind"), { target: { value: "gold_out" } });
    const mode = (await screen.findByTestId("voucher-wage-mode")) as HTMLSelectElement;
    expect(Array.from(mode.options).map((o) => o.value)).toEqual(["money", "percent", "grams"]);
    fireEvent.change(mode, { target: { value: "percent" } });
    expect((screen.getByTestId("voucher-wage-mode") as HTMLSelectElement).value).toBe("percent");
    expect(screen.getByTestId("voucher-wage")).toBeTruthy();
  });
});

/** Exam row 77: a new voucher starts on the reference karat from settings, not a fixed 21. */
describe("reference karat", () => {
  it("starts the karat select on the settings value", async () => {
    const transport = new MockTransport({ latencyMs: 0 });
    const got = (await transport.call("gold.settings.get", {})) as { ok: boolean; value?: Record<string, unknown> };
    await transport.call("gold.settings.save", { ...(got.value ?? {}), ref_karat: 18 });
    render(<App transport={transport} modules={modules} history="memory" initialPath="/gold/vouchers" />);
    await screen.findByTestId("gold-vouchers");
    fireEvent.change(await screen.findByTestId("voucher-kind"), { target: { value: "gold_in" } });
    const karat = (await screen.findByTestId("voucher-karat")) as HTMLSelectElement;
    await waitFor(() => expect(karat.value).toBe("18"));
  });
});

/** Market-rate tick: ticked = today's market rate (read-only), unticked = manual entry. */
describe("market rate tick", () => {
  it("locks the fx rate to the market rate while ticked and frees it when unticked", async () => {
    const transport = new MockTransport({ latencyMs: 0 });
    await transport.call("core.settings.save", { section: "rates", value: [{ code: "USD", rate: "1480" }] });
    render(
      <App
        transport={transport}
        modules={modules}
        history="memory"
        initialPath="/gold/vouchers"
      />,
    );
    await screen.findByTestId("gold-vouchers");
    fireEvent.change(await screen.findByTestId("voucher-kind"), { target: { value: "to_weight" } });
    fireEvent.change(await screen.findByTestId("voucher-rate-unit"), { target: { value: "USD" } });
    const fx = (await screen.findByTestId("voucher-rate-fx")) as HTMLInputElement;
    const tick = screen.queryByTestId("voucher-rate-fx-market") as HTMLInputElement | null;
    expect(tick).not.toBeNull();
    expect(tick?.checked).toBe(true);
    expect(fx.readOnly).toBe(true);
    fireEvent.click(tick as HTMLInputElement);
    await waitFor(() => expect((screen.getByTestId("voucher-rate-fx") as HTMLInputElement).readOnly).toBe(false));
    fireEvent.click(screen.getByTestId("voucher-rate-fx-market"));
    await waitFor(() => expect((screen.getByTestId("voucher-rate-fx") as HTMLInputElement).readOnly).toBe(true));
  });
});
