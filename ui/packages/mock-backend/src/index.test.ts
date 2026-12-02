import { errorEnvelope } from "@sarbast/client-core";
import { describe, expect, it } from "vitest";
import { MOCK_BACKEND_MARKER, MockTransport } from "./index";

const fixed = () => new Date(2026, 11, 2, 10, 0, 0);

describe("MockTransport", () => {
  it("answers core.system.hello with string-typed numbers", async () => {
    const r = await new MockTransport({ latencyMs: 0, now: fixed }).call("core.system.hello", {});
    expect(r).toMatchObject({
      ok: true,
      value: { business_date: "2026-12-02", open_documents: "12", server_version: MOCK_BACKEND_MARKER },
    });
  });
  it("injects configured failures", async () => {
    const failure = errorEnvelope("demo.down", "unavailable");
    const r = await new MockTransport({ latencyMs: 0, failures: { "core.system.hello": failure } }).call(
      "core.system.hello",
      {},
    );
    expect(r).toEqual({ ok: false, error: failure });
  });
  it("returns not_found for unknown capabilities", async () => {
    const r = await new MockTransport({ latencyMs: 0 }).call("nope.nothing", {});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.kind).toBe("not_found");
  });
});
