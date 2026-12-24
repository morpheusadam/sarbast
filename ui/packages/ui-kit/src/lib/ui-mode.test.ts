import { beforeEach, describe, expect, it } from "vitest";
import { resetDevicePrefCache } from "./device-prefs";
import { getUiMode, setUiMode } from "./ui-mode";

describe("ui mode", () => {
  beforeEach(() => {
    localStorage.clear();
    resetDevicePrefCache();
  });
  it("is Advanced until someone chooses Simple, and remembers the choice", () => {
    expect(getUiMode()).toBe("advanced");
    setUiMode("simple");
    resetDevicePrefCache();
    expect(getUiMode()).toBe("simple");
  });
  it("treats an unknown stored value as Advanced", () => {
    localStorage.setItem("sarbast.pref.ui.mode", JSON.stringify("weird"));
    resetDevicePrefCache();
    expect(getUiMode()).toBe("advanced");
  });
});
