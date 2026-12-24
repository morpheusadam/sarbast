import { beforeEach, describe, expect, it } from "vitest";
import { resetDevicePrefCache, setDevicePref } from "./device-prefs";
import { EXAMPLE_HINTS_PREF, exampleHintsOn, hintPlaceholder } from "./example-hints";

describe("example hints", () => {
  beforeEach(() => {
    localStorage.clear();
    resetDevicePrefCache();
  });

  it("defaults to ON and follows the pref", () => {
    expect(exampleHintsOn()).toBe(true);
    setDevicePref(EXAMPLE_HINTS_PREF, false);
    expect(exampleHintsOn()).toBe(false);
  });

  it("shows the example only while hints are on", () => {
    expect(hintPlaceholder(true, "Acme Ltd", undefined)).toBe("Acme Ltd");
    expect(hintPlaceholder(false, "Acme Ltd", undefined)).toBeUndefined();
    expect(hintPlaceholder(true, undefined, undefined)).toBeUndefined();
  });

  it("an explicit placeholder always wins", () => {
    expect(hintPlaceholder(false, "x", "search")).toBe("search");
    expect(hintPlaceholder(true, "x", "search")).toBe("search");
  });
});
