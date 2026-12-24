import { beforeEach, describe, expect, it } from "vitest";
import { clearLast, lastOr, readLast, writeLast } from "./last-used";

describe("last-used", () => {
  beforeEach(() => clearLast());
  it("remembers and validates", () => {
    expect(readLast("a")).toBe("");
    writeLast("a", "x");
    expect(readLast("a")).toBe("x");
    expect(lastOr("a", ["x", "y"], "y")).toBe("x");
    expect(lastOr("a", ["y"], "y")).toBe("y");
    writeLast("a", "");
    expect(readLast("a")).toBe("x");
  });
});
