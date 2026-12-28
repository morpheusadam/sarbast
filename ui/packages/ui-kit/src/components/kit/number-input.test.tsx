import { act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NumberInput } from "./smart-inputs";
import { resetDevicePrefCache } from "../../lib/device-prefs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const seen = { v: "" };
let setOutside: (v: string) => void = () => undefined;

function Field({ signed }: { signed?: boolean }) {
  const [v, setV] = useState("");
  useEffect(() => {
    setOutside = setV;
  }, []);
  useEffect(() => {
    seen.v = v;
  }, [v]);
  return <NumberInput value={v} onValueChange={setV} signed={signed} aria-label="f" />;
}

const input = () => host.querySelector("input") as HTMLInputElement;
const error = () => host.querySelector('[data-testid="number-error"]');

function type(text: string) {
  act(() => {
    input().focus();
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    set?.call(input(), text);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function leave() {
  act(() => {
    input().dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
}
function mount(signed?: boolean) {
  act(() => root.render(<Field signed={signed} />));
}

beforeEach(() => {
  localStorage.clear();
  seen.v = "";
  resetDevicePrefCache();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("NumberInput never turns unreadable text into a different number (A8-1, A8-2)", () => {
  it.each([
    ["-500", false],
    ["1.234,56", false],
    ["1.2.3", false],
    ["5k", false],
    ["abc", false],
    ["5-3", true],
  ])("%s (signed=%s): text kept, nothing stored, error shown", (text, signed) => {
    mount(signed);
    type("7");
    expect(seen.v).toBe("7");
    type(text);
    expect(input().value).toBe(text);
    expect(seen.v).toBe("");
    leave();
    expect(input().value).toBe(text);
    expect(seen.v).toBe("");
    expect(error()).not.toBeNull();
    expect(input().getAttribute("aria-invalid")).toBe("true");
  });

  it("fixing the text clears the error and stores the number", () => {
    mount();
    type("5k");
    leave();
    expect(error()).not.toBeNull();
    type("5");
    leave();
    expect(error()).toBeNull();
    expect(seen.v).toBe("5");
  });
});

describe("NumberInput keeps reading valid text the same way", () => {
  it.each([
    ["1234.5", "1234.5", "1,234.5", false],
    ["1,234.50", "1234.50", "1,234.50", false],
    ["۱٬۲۳۴٫۵", "1234.5", "1,234.5", false],
    ["١٢٣٤٫٥", "1234.5", "1,234.5", false],
    ["12/5", "12.5", "12.5", false],
    ["-500", "-500", "-500", true],
    ["-1234.5", "-1234.5", "-1,234.5", true],
    [".5", ".5", ".5", false],
  ])("%s -> value %s, shown %s", (text, value, shown, signed) => {
    mount(signed);
    type(text);
    expect(seen.v).toBe(value);
    expect(input().value).toBe(shown);
    expect(error()).toBeNull();
  });

  it("a typed unit word is read as a unit and stored on leave", () => {
    mount();
    type("18عیار");
    leave();
    expect(seen.v).toBe("18");
    expect(error()).toBeNull();
  });

  it("a trailing dot or a lone minus is cleaned up when the field is left", () => {
    mount(true);
    type("5.");
    expect(seen.v).toBe("5.");
    leave();
    expect(seen.v).toBe("5");
    type("-");
    expect(seen.v).toBe("-");
    leave();
    expect(seen.v).toBe("");
    type(".5");
    leave();
    expect(seen.v).toBe("0.5");
  });

  it("always uses right-aligned tabular digits (FLOW-4.5)", () => {
    act(() => root.render(<Field />));
    expect(input().className).toContain("tabular-nums");
    expect(input().className).toContain("text-end");
  });
});

describe("NumberInput and Escape", () => {
  const form = { clear: () => {} };
  function Form() {
    const [v, setV] = useState("5");
    useEffect(() => {
      form.clear = () => setV("");
      seen.v = v;
    }, [v]);
    return <NumberInput value={v} onValueChange={setV} aria-label="f" />;
  }
  const escape = () => {
    const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => {
      input().dispatchEvent(e);
    });
    return e;
  };

  it("brings back the number the user cleared", () => {
    act(() => root.render(<Form />));
    type("");
    expect(seen.v).toBe("");
    escape();
    expect(seen.v).toBe("5");
  });

  it("leaves Escape to the dialog after the form emptied the field", () => {
    act(() => root.render(<Form />));
    act(() => input().focus());
    act(() => form.clear());
    const e = escape();
    expect(seen.v).toBe("");
    expect(e.defaultPrevented).toBe(false);
  });
});
describe("NumberInput drops a rejected draft when the value is set from outside", () => {
  it("shows the new value, not the stale rejected text", () => {
    mount();
    type("5k");
    leave();
    expect(error()).not.toBeNull();
    act(() => setOutside("42"));
    expect(input().value).toBe("42");
    expect(error()).toBeNull();
    expect(input().getAttribute("aria-invalid")).not.toBe("true");
  });
  it("typing still keeps its own draft while the parent echoes the value back", () => {
    mount();
    type("5.");
    expect(input().value).toBe("5.");
    expect(seen.v).toBe("5.");
  });
});
