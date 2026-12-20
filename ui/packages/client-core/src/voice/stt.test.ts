import { afterEach, describe, expect, it } from "vitest";
import { FakeStt, offlineStt, pickStt, registerOfflineStt } from "./stt";

afterEach(() => {
  registerOfflineStt(undefined);
  delete (globalThis as { __sarbastSttStub?: unknown }).__sarbastSttStub;
});

describe("FakeStt", () => {
  it("returns its transcripts in order and then repeats the last one", async () => {
    const stt = new FakeStt(["one", "two"]);
    expect(stt.available()).toBe(true);
    expect(await stt.listen({ lang: "fa" })).toBe("one");
    expect(await stt.listen({ lang: "fa" })).toBe("two");
    expect(await stt.listen({ lang: "fa" })).toBe("two");
  });
});

describe("offline engine", () => {
  it("is unavailable until an engine is registered", async () => {
    expect(offlineStt().available()).toBe(false);
    await expect(offlineStt().listen({ lang: "fa" })).rejects.toThrow("speech_unavailable");
  });
  it("uses a ready registered engine", async () => {
    registerOfflineStt({ name: "t", ready: () => true, transcribe: async () => "heard" });
    expect(offlineStt().available()).toBe(true);
    expect(await offlineStt().listen({ lang: "fa" })).toBe("heard");
  });
});

describe("pickStt", () => {
  it("prefers an injected stub over every real engine", () => {
    const fake = new FakeStt(["x"]);
    (globalThis as { __sarbastSttStub?: unknown }).__sarbastSttStub = fake;
    expect(pickStt()).toBe(fake);
  });
  it("prefers the offline engine when one is ready", () => {
    registerOfflineStt({ name: "t", ready: () => true, transcribe: async () => "" });
    expect(pickStt()?.id).toBe("offline");
  });
  it("is undefined when nothing can listen", () => {
    expect(pickStt()).toBeUndefined();
  });
});
