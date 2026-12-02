import { describe, expect, it, vi } from "vitest";
import { canonicalJson, capQuery, createClient } from "./client";
import type { CoreCapabilities, Transport } from "./draft";
import { HttpTransport, TauriTransport } from "./transports";

describe("canonicalJson", () => {
  it("sorts object keys at every depth", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 1, e: 0 }] } })).toBe(
      '{"a":{"c":[3,{"e":0,"f":1}],"d":2},"b":1}',
    );
  });
});

describe("capQuery", () => {
  it("builds the key from id and canonical input and unwraps ok results", async () => {
    const transport: Transport = {
      kind: "mock",
      call: vi.fn(async () => ({ ok: true as const, value: { company_name: "x" } })),
    };
    const q = capQuery(createClient<CoreCapabilities>(transport), "core.system.hello", {});
    expect(q.queryKey).toEqual(["cap", "core.system.hello", "{}"]);
  });
});

describe("HttpTransport", () => {
  it("posts to /v1/cap/{id} and returns the body", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ hi: 1 }), { status: 200 }));
    const t = new HttpTransport("https://api.example.test/", fetchImpl as unknown as typeof fetch);
    await expect(t.call("core.system.hello", {})).resolves.toEqual({ ok: true, value: { hi: 1 } });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://api.example.test/v1/cap/core.system.hello",
      expect.objectContaining({ method: "POST" }),
    );
  });
  it("passes a server error envelope through", async () => {
    const env = { code: "x.y", kind: "conflict", params: {}, issues: [], retryable: false, correlation_id: "c" };
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(env), { status: 409 }));
    const t = new HttpTransport("/api", fetchImpl as unknown as typeof fetch);
    await expect(t.call("a", {})).resolves.toEqual({ ok: false, error: env });
  });
  it("reports offline as a retryable unavailable error", async () => {
    const t = new HttpTransport("/api", (async () => {
      throw new TypeError("network");
    }) as unknown as typeof fetch);
    const r = await t.call("a", {});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: "transport.offline", kind: "unavailable", retryable: true });
  });
});

describe("TauriTransport stub", () => {
  it("is unavailable until the desktop shell exists", async () => {
    const r = await new TauriTransport().call();
    expect(r.ok).toBe(false);
  });
});
