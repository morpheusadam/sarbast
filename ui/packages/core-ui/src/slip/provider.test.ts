import { describe, expect, it } from "vitest";
import { fakeAiProvider, localOcrProvider, slipProvider } from "./provider";

describe("slip provider choice", () => {
  it("uses local OCR unless AI is switched on", async () => {
    const ai = fakeAiProvider();
    expect(slipProvider()).toBe(localOcrProvider);
    expect(slipProvider({ ai })).toBe(localOcrProvider);
    expect(slipProvider({ aiEnabled: true, ai })).toBe(ai);
    expect(slipProvider({ aiEnabled: true })).toBe(localOcrProvider);
  });

  it("the fake AI provider returns canned fields with no network", async () => {
    const fields = { ref: { value: "123456", confidence: 0.9 } };
    const seen: number[] = [];
    const out = await fakeAiProvider(fields as never).read("data:image/png;base64,AA", (f) => seen.push(f));
    expect(out).toBe(fields);
    expect(seen).toEqual([1]);
  });
});
