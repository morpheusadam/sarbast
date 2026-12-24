import { describe, expect, it } from "vitest";
import { queriesReady } from "./queries-ready";

describe("queriesReady (F57 first-click guard)", () => {
  it("is not ready while any default-feeding query is pending", () => {
    expect(queriesReady({ isPending: false }, { isPending: true })).toBe(false);
    expect(queriesReady({ isPending: true })).toBe(false);
  });
  it("is ready once all answered, and with nothing to wait for", () => {
    expect(queriesReady({ isPending: false }, { isPending: false })).toBe(true);
    expect(queriesReady()).toBe(true);
  });
});
