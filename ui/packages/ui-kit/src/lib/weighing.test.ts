import { beforeEach, describe, expect, it } from "vitest";
import { resetDevicePrefCache, setDevicePref } from "./device-prefs";
import { createScale, FakeScale, gramsToQty, readStable, SCALE_CAPS, SCAN_PREF, WebSerialScale } from "./weighing";

describe("FakeScale and readStable", () => {
  it("returns a steady weight at once", async () => {
    expect(await readStable(new FakeScale("500"), { delayMs: 0 })).toEqual({ ok: true, grams: "500" });
  });
  it("waits out unsteady readings", async () => {
    expect(await readStable(new FakeScale("120.5", 2), { delayMs: 0 })).toEqual({ ok: true, grams: "120.5" });
  });
  it("gives up when it never settles", async () => {
    expect(await readStable(new FakeScale("500", 99), { tries: 3, delayMs: 0 })).toEqual({
      ok: false,
      reason: "unsteady",
    });
  });
  it("refuses an empty pan", async () => {
    expect(await readStable(new FakeScale("0"), { delayMs: 0 })).toEqual({ ok: false, reason: "empty" });
  });
  it("reports a missing scale", async () => {
    expect(await readStable({ id: "none", read: () => Promise.resolve(null) })).toEqual({
      ok: false,
      reason: "unavailable",
    });
  });
});

describe("gramsToQty", () => {
  it("keeps grams and moves the point for kilograms with string math", () => {
    expect(gramsToQty("250", "gram")).toBe("250");
    expect(gramsToQty("1250", "kg")).toBe("1.25");
    expect(gramsToQty("50", "kg")).toBe("0.05");
    expect(gramsToQty("2000", "kg")).toBe("2");
    expect(gramsToQty("500.5", "kg")).toBe("0.5005");
    expect(gramsToQty("5", "piece")).toBeNull();
    expect(gramsToQty("x", "gram")).toBeNull();
  });
});

describe("createScale", () => {
  beforeEach(() => {
    localStorage.clear();
    resetDevicePrefCache();
  });
  it("is off by default and the serial adapter is behind the capability flag", async () => {
    expect(createScale()).toBeNull();
    setDevicePref(SCAN_PREF.scaleOn, true);
    expect(createScale()?.id).toBe("fake");
    setDevicePref(SCAN_PREF.scaleAdapter, "webserial");
    expect(SCALE_CAPS.webSerial).toBe(false);
    expect(createScale()).toBeNull();
    expect(await new WebSerialScale().read()).toBeNull();
  });
  it("builds the demo scale from the settings", async () => {
    setDevicePref(SCAN_PREF.scaleOn, true);
    setDevicePref(SCAN_PREF.fakeGrams, 750);
    setDevicePref(SCAN_PREF.fakeUnsteady, 1);
    const s = createScale();
    expect(await s?.read()).toEqual({ grams: "750", stable: false });
    expect(await s?.read()).toEqual({ grams: "750", stable: true });
  });
});
