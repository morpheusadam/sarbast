import { beforeEach, describe, expect, it } from "vitest";
import { clampInt, getDevicePref, resetDevicePrefCache, setDevicePref } from "./device-prefs";

describe("device prefs", () => {
  beforeEach(() => {
    localStorage.clear();
    resetDevicePrefCache();
  });
  it("returns the default, then the stored value", () => {
    expect(getDevicePref("a", true)).toBe(true);
    setDevicePref("a", false);
    resetDevicePrefCache();
    expect(getDevicePref("a", true)).toBe(false);
  });
  it("ignores a stored value of another type or broken json", () => {
    localStorage.setItem("sarbast.pref.n", '"text"');
    localStorage.setItem("sarbast.pref.m", "{oops");
    expect(getDevicePref("n", 7)).toBe(7);
    expect(getDevicePref("m", 3)).toBe(3);
  });
  it("clamps typed whole numbers", () => {
    expect(clampInt("500", 0, 365, 7)).toBe(365);
    expect(clampInt("-4", 0, 365, 7)).toBe(0);
    expect(clampInt("x", 0, 365, 7)).toBe(7);
    expect(clampInt("12", 0, 365, 7)).toBe(12);
  });
});
