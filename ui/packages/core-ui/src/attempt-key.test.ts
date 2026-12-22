import { describe, expect, it } from "vitest";
import { type Attempt, attemptKey } from "./attempt-key";

describe("attemptKey", () => {
  const counter = () => {
    let n = 0;
    return () => `k${++n}`;
  };

  it("reuses the key while the same request is retried", () => {
    const slot: { current: Attempt | null } = { current: null };
    const next = counter();
    expect(attemptKey(slot, { a: 1 }, next)).toBe("k1");
    expect(attemptKey(slot, { a: 1 }, next)).toBe("k1");
  });

  it("issues a new key when the input changes", () => {
    const slot: { current: Attempt | null } = { current: null };
    const next = counter();
    expect(attemptKey(slot, { a: 1 }, next)).toBe("k1");
    expect(attemptKey(slot, { a: 2 }, next)).toBe("k2");
  });

  it("issues a new key after the slot is cleared by a confirmed save", () => {
    const slot: { current: Attempt | null } = { current: null };
    const next = counter();
    expect(attemptKey(slot, { a: 1 }, next)).toBe("k1");
    slot.current = null;
    expect(attemptKey(slot, { a: 1 }, next)).toBe("k2");
  });
});
