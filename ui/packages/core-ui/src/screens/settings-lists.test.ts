import { describe, expect, it } from "vitest";
import { listKindOf } from "./settings";

describe("listKindOf", () => {
  const kinds = ["bank", "city", "section"] as const;
  it("picks a list the menu asked for", () => {
    expect(listKindOf("city", kinds)).toBe("city");
    expect(listKindOf("section", kinds)).toBe("section");
  });
  it("ignores unknown, not-enabled or non-string kinds", () => {
    expect(listKindOf("lab", kinds)).toBeNull();
    expect(listKindOf(undefined, kinds)).toBeNull();
    expect(listKindOf(5, kinds)).toBeNull();
  });
});
