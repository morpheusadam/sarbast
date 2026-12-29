import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_TIERS, minCharsFor, SearchRunner } from "./party-search";

describe("minCharsFor tiers", () => {
  it("uses 1, 2, 3 letters at the default edges", () => {
    expect(minCharsFor(0)).toBe(1);
    expect(minCharsFor(100)).toBe(1);
    expect(minCharsFor(101)).toBe(2);
    expect(minCharsFor(1000)).toBe(2);
    expect(minCharsFor(1001)).toBe(3);
    expect(minCharsFor(1500)).toBe(3);
  });
  it("takes the middle tier while the total is unknown", () => {
    expect(minCharsFor(null)).toBe(DEFAULT_TIERS.mid);
  });
  it("follows custom values", () => {
    const tiers = { smallMax: 10, midMax: 20, small: 0, mid: 4, large: 5 };
    expect(minCharsFor(10, tiers)).toBe(0);
    expect(minCharsFor(11, tiers)).toBe(4);
    expect(minCharsFor(20, tiers)).toBe(4);
    expect(minCharsFor(21, tiers)).toBe(5);
  });
});

describe("SearchRunner", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const make = (need: number, search = vi.fn(async (q: string) => ({ items: [q], total: 1 }))) => {
    const states: string[] = [];
    const r = new SearchRunner<string>({
      search,
      minChars: () => need,
      debounceMs: 150,
      onChange: (s) => states.push(s.status),
    });
    return { r, search, states };
  };
  it("asks nothing below the minimum", async () => {
    const { r, search } = make(3);
    r.query("ab");
    await vi.advanceTimersByTimeAsync(500);
    expect(search).not.toHaveBeenCalled();
    expect(r.state.status).toBe("short");
  });
  it("debounces: one call for fast typing", async () => {
    const { r, search } = make(1);
    r.query("a");
    await vi.advanceTimersByTimeAsync(50);
    r.query("al");
    await vi.advanceTimersByTimeAsync(50);
    r.query("ali");
    await vi.advanceTimersByTimeAsync(200);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search.mock.calls[0]?.[0]).toBe("ali");
    expect(r.state.status).toBe("ready");
  });
  it("an empty box runs at once", async () => {
    const { r, search } = make(3);
    r.query("");
    await vi.advanceTimersByTimeAsync(0);
    expect(search).toHaveBeenCalledTimes(1);
  });
  it("cancel drops a pending call", async () => {
    const { r, search } = make(1);
    r.query("ali");
    r.cancel();
    await vi.advanceTimersByTimeAsync(500);
    expect(search).not.toHaveBeenCalled();
  });
  // React runs a mount effect twice in development: query, cancel, query again
  it("asks for the recent people again after a cancel", async () => {
    const { r } = make(1);
    r.query("");
    r.cancel();
    r.query("");
    await vi.advanceTimersByTimeAsync(0);
    expect(r.state.status).toBe("ready");
  });
  it("reports an error", async () => {
    const { r } = make(
      1,
      vi.fn(async () => Promise.reject(new Error("x"))),
    );
    r.query("ali");
    await vi.advanceTimersByTimeAsync(300);
    expect(r.state.status).toBe("error");
  });
});
