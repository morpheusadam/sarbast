import { act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NumberInput } from "./smart-inputs";
import { resetDevicePrefCache, setDevicePref } from "../../lib/device-prefs";
import type { SheetKind } from "../../lib/sheet-prefs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const seen = { v: "" };

function Field({ kind, settle }: { kind: SheetKind; settle?: (t: string) => string | null }) {
  const [v, setV] = useState("");
  useEffect(() => {
    seen.v = v;
  }, [v]);
  return <NumberInput value={v} onValueChange={setV} spreadsheet={kind} settle={settle} aria-label="f" />;
}

const input = () => host.querySelector("input") as HTMLInputElement;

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
function mount(kind: SheetKind, settle?: (t: string) => string | null) {
  act(() => root.render(<Field kind={kind} settle={settle} />));
}
const ayar = (t: string) => (/^\d+k$/i.test(t.trim()) ? String(Number.parseInt(t, 10) * 40) : null);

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

describe("spreadsheet input on weight, percent and ayar fields", () => {
  it("ON: a weight takes Persian digits, ٫ and a formula", () => {
    setDevicePref("sheet.enabled", true);
    mount("weight");
    type("۱۲٫۵");
    expect(seen.v).toBe("12.5");
    type("=10+2.5");
    leave();
    expect(seen.v).toBe("12.5");
    type("=1.5*4");
    leave();
    expect(seen.v).toBe("6");
  });
  it("OFF: a weight does not read formulas", () => {
    setDevicePref("sheet.enabled", false);
    mount("weight");
    type("=10+2");
    leave();
    expect(seen.v).toBe("");
  });
  it("ON: a percent takes a trailing % and the / decimal mark", () => {
    setDevicePref("sheet.enabled", true);
    mount("percent");
    type("۱۵٪");
    type("12/5%");
    leave();
    expect(seen.v).toBe("12.5");
  });
  it("OFF: a percent sign is not accepted", () => {
    setDevicePref("sheet.enabled", false);
    mount("percent");
    type("12%");
    leave();
    expect(seen.v).toBe("");
  });
  it("ON: an ayar shorthand is settled on leaving; plain typing stays", () => {
    setDevicePref("sheet.enabled", true);
    mount("ayar", ayar);
    type("18k");
    leave();
    expect(seen.v).toBe("720");
    type("750");
    leave();
    expect(seen.v).toBe("750");
  });
  it("OFF: the ayar shorthand is ignored", () => {
    setDevicePref("sheet.enabled", false);
    mount("ayar", ayar);
    type("18k");
    leave();
    expect(seen.v).toBe(""); // c438689 dropped k as a unit word: 18k is rejected, never settled
  });
  it("OFF: the rejected ayar text stays visible with an inline error, ON clears it", () => {
    setDevicePref("sheet.enabled", false);
    mount("ayar", ayar);
    type("18k");
    leave();
    expect(input().value).toBe("18k");
    expect(input().getAttribute("aria-invalid")).toBe("true");
    expect(host.querySelector("[data-testid=number-error]")).not.toBeNull();
    // F41: the message names the failing field (its aria-label)
    expect(host.querySelector("[data-testid=number-error]")?.textContent?.startsWith("f: ")).toBe(true);
    type("750");
    expect(host.querySelector("[data-testid=number-error]")).toBeNull();
    leave();
    expect(seen.v).toBe("750");
    expect(input().getAttribute("aria-invalid")).toBeNull();
  });
});
