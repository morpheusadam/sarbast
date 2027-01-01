import { afterEach, describe, expect, it } from "vitest";
import { catalogs } from "./catalog";
import { getMessageOverlay, isMessageKey, isolate, overlayKey, setMessageOverlay, translate } from "./translate";

describe("translate", () => {
  it("returns Persian text for fa", () => {
    expect(translate("shell.app.name", "fa")).toBe("ژمیریار دسکتاپ");
  });
  it("wraps inserted values in first-strong isolates (UXR-R12)", () => {
    expect(translate("core.home.greeting", "en", { name: "ACME" })).toBe(`Hello, ${isolate("ACME")}`);
    expect(isolate("x")).toBe("⁨x⁩");
  });
  it("shows numbers in the chosen digit set", () => {
    expect(translate("core.home.sales_count", "fa", { count: 12 }, "native")).toContain("۱۲");
    expect(translate("core.home.sales_count", "fa", { count: 12 }, "latn")).toContain("12");
  });
  it("returns Central Kurdish text for ckb", () => {
    expect(translate("core.home.title", "ckb")).toBe("ماڵەوە");
  });
  it("knows every catalog key and rejects unknown keys", () => {
    for (const key of Object.keys(catalogs.en).filter((k) => k !== "$schema")) {
      expect(isMessageKey(key)).toBe(true);
    }
    expect(isMessageKey("shell.nope")).toBe(false);
  });
});

describe("message overlay (edition profiles)", () => {
  afterEach(() => setMessageOverlay(null));
  it("shows another message while a profile maps the key", () => {
    const plain = translate("core.home.title", "en");
    setMessageOverlay({ "core.home.title": "shell.app.name" });
    expect(translate("core.home.title", "en")).toBe(translate("shell.app.name", "en"));
    expect(translate("core.home.title", "en")).not.toBe(plain);
    expect(overlayKey("core.home.title")).toBe("shell.app.name");
  });
  it("ignores a target that is not a real message key", () => {
    setMessageOverlay({ "core.home.title": "gold.nope.nothing" });
    expect(translate("core.home.title", "en")).toBe("Home");
    expect(overlayKey("core.home.title")).toBe("core.home.title");
  });
  it("leaves other keys alone and clears with null", () => {
    setMessageOverlay({ "core.home.title": "shell.app.name" });
    expect(translate("shell.app.name", "fa")).toBe("ژمیریار دسکتاپ");
    setMessageOverlay(null);
    expect(getMessageOverlay()).toEqual({});
    expect(translate("core.home.title", "en")).toBe("Home");
  });
});
