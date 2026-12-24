import { describe, expect, it } from "vitest";
import {
  isSarbastCode,
  notImplemented,
  problemToEnvelope,
  SARBAST_ERROR_CODES,
  toEnvelope,
  SotunError,
} from "./errors";

describe("problemToEnvelope", () => {
  it("lists the 17 contract codes", () => {
    expect(SARBAST_ERROR_CODES).toHaveLength(17);
    expect(isSarbastCode("entry_unbalanced")).toBe(true);
    expect(isSarbastCode("toString")).toBe(false);
  });

  it("passes a Sarbast backend code through with its kind", () => {
    const e = problemToEnvelope(409, { code: "period_closed", title: "x", status: 409 });
    expect(e.code).toBe("period_closed");
    expect(e.kind).toBe("conflict");
    expect(e.retryable).toBe(false);
  });

  it("maps statuses to the default codes", () => {
    expect(problemToEnvelope(401, null).code).toBe("auth_required");
    expect(problemToEnvelope(403, { code: "auth.csrf" })).toMatchObject({ code: "forbidden", kind: "permission" });
    expect(problemToEnvelope(404, {})).toMatchObject({ code: "not_found", kind: "not_found" });
    expect(problemToEnvelope(409, {})).toMatchObject({ code: "stale_version", kind: "conflict" });
    expect(problemToEnvelope(412, {}).code).toBe("stale_version");
    expect(problemToEnvelope(422, {})).toMatchObject({ code: "validation", kind: "validation" });
    expect(problemToEnvelope(500, {})).toMatchObject({ code: "internal", kind: "internal", retryable: false });
    expect(problemToEnvelope(503, {})).toMatchObject({ code: "internal", retryable: true });
    expect(problemToEnvelope(429, {})).toMatchObject({ kind: "unavailable", retryable: true });
  });

  it("keeps the foreign backend code in params", () => {
    const e = problemToEnvelope(403, { code: "auth.csrf" });
    expect(e.params.backend_code).toBe("auth.csrf");
    expect(e.params.status).toBe("403");
  });

  it("turns an unknown capability into not_implemented", () => {
    const e = problemToEnvelope(404, { code: "kernel.unknown_capability" });
    expect(e.code).toBe("not_implemented");
    expect(e.kind).toBe("unavailable");
    expect(e.retryable).toBe(false);
  });

  it("reads params from /params/<key> and issues from other paths", () => {
    const e = problemToEnvelope(422, {
      code: "insufficient_stock",
      errors: [
        { path: "/params/item", code: "p", message: "Gold ring" },
        { path: "/lines/0/qty", code: "too_big", message: "max 3" },
      ],
    });
    expect(e.code).toBe("insufficient_stock");
    expect(e.params.item).toBe("Gold ring");
    expect(e.issues).toEqual([{ path: "/lines/0/qty", code: "too_big", params: { message: "max 3" } }]);
  });

  it("uses the response correlation id when given", () => {
    expect(problemToEnvelope(500, {}, "req-1").correlation_id).toBe("req-1");
  });
});

describe("helpers", () => {
  it("notImplemented names the capability", () => {
    const e = notImplemented("core.invoice.list");
    expect(e).toMatchObject({ code: "not_implemented", kind: "unavailable", retryable: false });
    expect(e.params.capability).toBe("core.invoice.list");
  });

  it("toEnvelope unwraps SotunError and wraps anything else", () => {
    const env = notImplemented("x");
    expect(toEnvelope(new SotunError(env))).toBe(env);
    expect(toEnvelope(new Error("boom"))).toMatchObject({ code: "internal", params: { message: "boom" } });
  });
});
