import { describe, expect, it } from "vitest";

const screens = import.meta.glob(["./screens/*.tsx", "../../gold-ui/src/*.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

describe("dates use the shared Jalali-aware picker (G-A53)", () => {
  it("scans the screens", () => {
    expect(Object.keys(screens).length).toBeGreaterThan(30);
  });
  it("no screen draws a raw browser date input", () => {
    const raw = Object.entries(screens)
      .filter(([file]) => !file.endsWith(".test.tsx"))
      .filter(([, src]) => /<input[^>]*type=["']date["']/.test(src) || /<Input[^>]*type=["']date["']/.test(src))
      .map(([file]) => file);
    expect(raw).toEqual([]);
  });
});
