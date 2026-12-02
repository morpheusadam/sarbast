import { describe, expect, it } from "vitest";
import { catalogs } from "./catalog";
import { isMessageKey, isolate, translate } from "./translate";

describe("translate", () => {
  it("returns Persian text for fa", () => {
    expect(translate("shell.app.name", "fa")).toBe("سربست");
  });
  it("wraps inserted values in first-strong isolates (UXR-R12)", () => {
    expect(translate("core.home.greeting", "en", { company: "ACME" })).toBe(`Welcome to ${isolate("ACME")}`);
    expect(isolate("x")).toBe("⁨x⁩");
  });
  it("shows numbers in the chosen digit set", () => {
    expect(translate("core.home.open_documents", "fa", { count: 12 }, "native")).toContain("۱۲");
    expect(translate("core.home.open_documents", "fa", { count: 12 }, "latn")).toContain("12");
  });
  it("falls back to English for untranslated ckb strings", () => {
    expect(translate("core.home.title", "ckb")).toBe("Home");
  });
  it("knows every catalog key and rejects unknown keys", () => {
    for (const key of Object.keys(catalogs.en).filter((k) => k !== "$schema")) {
      expect(isMessageKey(key)).toBe(true);
    }
    expect(isMessageKey("shell.nope")).toBe(false);
  });
});
