import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearLast, readLast, useLastUsed, writeLast } from "./last-used";
import { foldNumberText } from "./input-parse";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Probe({ valid }: { valid: string[] }) {
  const [v, setV] = useLastUsed("t.box", valid, "fallback");
  return (
    <button type="button" data-testid="v" onClick={() => setV("a")}>
      {v}
    </button>
  );
}

describe("useLastUsed", () => {
  let host: HTMLDivElement;
  beforeEach(() => {
    clearLast();
    host = document.createElement("div");
    document.body.append(host);
  });
  afterEach(() => host.remove());

  it("starts from the remembered value, falls back when invalid, and remembers picks", () => {
    writeLast("t.box", "b");
    const root = createRoot(host);
    act(() => root.render(<Probe valid={["a", "b"]} />));
    expect(host.textContent).toBe("b");
    act(() => root.render(<Probe valid={["a"]} />));
    expect(host.textContent).toBe("fallback");
    act(() => host.querySelector("button")?.click());
    expect(host.textContent).toBe("a");
    expect(readLast("t.box")).toBe("a");
    act(() => root.unmount());
  });
});

describe("tel / numeric digit folding (G-C4)", () => {
  it("folds Persian and Arabic digits and separators to ASCII", () => {
    expect(foldNumberText("۰۹۱۲۳۴۵۶۷۸۹")).toBe("09123456789");
    expect(foldNumberText("٠١٢٣٤٥٦٧٨٩")).toBe("0123456789");
    expect(foldNumberText("۱٬۲۰۰٫۵")).toBe("1,200.5");
  });
});
