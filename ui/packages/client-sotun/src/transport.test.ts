import { describe, expect, it, vi } from "vitest";
import { SotunError } from "./errors";
import type { FetchLike } from "./http";
import { REPORT_ROUTES } from "./report-routes";
import { SotunTransport } from "./transport";

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  credentials?: RequestCredentials;
}

function json(status: number, body: unknown): Response {
  return new Response(body === null ? "" : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function setup(respond: (seen: Seen) => Response) {
  const calls: Seen[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    const seen: Seen = {
      url,
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      credentials: init?.credentials,
    };
    calls.push(seen);
    return respond(seen);
  };
  const t = new SotunTransport({ fetch: fetchImpl });
  t.session.select({ id: "w1", slug: "acme", name: "Acme Gold" });
  return { t, calls };
}

describe("SotunTransport", () => {
  it("is an http transport", () => {
    expect(new SotunTransport().kind).toBe("http");
  });

  it("passes sb_ ids to the tenant capability route with credentials, CSRF and idempotency key", async () => {
    const { t, calls } = setup(() => json(200, { ok: true, area: "gold" }));
    const r = await t.call("sb_gold.health.ping", { a: 1 }, { idempotencyKey: "k1" });
    expect(r).toEqual({ ok: true, value: { ok: true, area: "gold" } });
    expect(calls[0]).toMatchObject({
      url: "/api/v1/t/acme/cap/sb_gold.health.ping",
      method: "POST",
      body: { a: 1 },
      credentials: "include",
    });
    expect(calls[0]?.headers["x-sotun"]).toBe("1");
    expect(calls[0]?.headers["idempotency-key"]).toBe("k1");
  });

  it("uses the global capability route without a workspace", async () => {
    const calls: string[] = [];
    const t = new SotunTransport({
      fetch: async (url) => {
        calls.push(url);
        return json(200, { pong: true });
      },
    });
    await t.call("sotun.system.ping", {});
    expect(calls).toEqual(["/api/v1/cap/sotun.system.ping"]);
  });

  it("answers not_implemented for an unknown UI id without a request", async () => {
    const respond = vi.fn(() => json(200, {}));
    const { t } = setup(respond);
    const r = await t.call("core.example.unknown", {});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: "not_implemented", kind: "unavailable" });
    expect(respond).not.toHaveBeenCalled();
  });

  it("maps a backend unknown capability to not_implemented", async () => {
    const { t } = setup(() => json(404, { code: "kernel.unknown_capability", status: 404 }));
    const r = await t.call("sb_gold.nope", {});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("not_implemented");
  });

  it("reports offline when fetch throws", async () => {
    const t = new SotunTransport({
      fetch: async () => {
        throw new TypeError("network");
      },
    });
    const r = await t.call("sotun.system.ping", {});
    expect(r).toMatchObject({ ok: false, error: { code: "transport.offline", kind: "unavailable", retryable: true } });
  });

  it("core.system.hello falls back to the workspace and server version", async () => {
    const { t } = setup(() => json(200, { pong: true, version: "9.9.9" }));
    const r = await t.call("core.system.hello", {});
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value).toMatchObject({
        company_name: "Acme Gold",
        open_documents: "0",
        server_version: "9.9.9",
        sample_amount: { unit: "IQD", minor: "0" },
      });
    }
  });

  it("core.session.unlock signs in without the cookie and ends that session at once", async () => {
    const { t, calls } = setup((seen) =>
      seen.url.endsWith("/auth/me")
        ? json(200, { user: { email: "a@example.test", display_name: "A" } })
        : json(200, { token: "temp" }),
    );
    expect(await t.call("core.session.unlock", { secret: "right horse" })).toEqual({ ok: true, value: { ok: true } });
    expect(calls.map((c) => [c.url, c.credentials])).toEqual([
      ["/api/v1/auth/me", "include"],
      ["/api/v1/auth/login", "omit"],
      ["/api/v1/auth/logout", "omit"],
    ]);
    expect(calls[2]?.headers.authorization).toBe("Bearer temp");
  });

  it.each([
    ["auth.invalid_credentials", false],
    ["auth.totp_required", true],
  ])("core.session.unlock reads %s as ok %s", async (code, ok) => {
    const { t } = setup((seen) =>
      seen.url.endsWith("/auth/me")
        ? json(200, { user: { email: "a@example.test", display_name: "A" } })
        : json(401, { code, status: 401 }),
    );
    expect(await t.call("core.session.unlock", { secret: "x" })).toEqual({ ok: true, value: { ok } });
  });

  it("core.report.run routes by report id and rejects unknown ids", async () => {
    const { t, calls } = setup(() => json(200, { rows: [] }));
    const r = await t.call("core.report.run", { id: "trial_balance", from: "2026-01-01", to: "2026-12-31" });
    expect(r.ok).toBe(true);
    expect(calls[0]?.url).toBe("/api/v1/t/acme/cap/sb_ledger.report.trial_balance");
    const bad = await t.call("core.report.run", { id: "nope" });
    expect(bad).toMatchObject({ ok: false, error: { code: "report.unknown", kind: "not_found" } });
  });

  it("every report route targets sb_<area>.report.<key>", () => {
    for (const route of Object.values(REPORT_ROUTES)) {
      expect(route.capability.startsWith(`sb_${route.area}.report.`)).toBe(true);
    }
  });

  it("extra adapters override built-ins and thrown SotunErrors become envelopes", async () => {
    const t = new SotunTransport({
      fetch: async () => json(200, {}),
      adapters: {
        "core.party.list": async (_i: never, api) => (await api.crud("sb_party", "party").list({ limit: 5 })).items,
      },
    });
    const r = await t.call("core.party.list", {});
    expect(r).toMatchObject({ ok: false, error: { code: "auth_required" } });
    expect(new SotunError(r.ok ? (undefined as never) : r.error).envelope.code).toBe("auth_required");
  });
});

describe("api.crud", () => {
  it("lists with a JSON filter and returns items", async () => {
    const { t, calls } = setup(() => json(200, { items: [{ id: "a", version: 1 }], next_cursor: "c2" }));
    const out = await t.api
      .crud("sb_party", "party")
      .list({ filter: { kind: "customer" }, sort: "-created_at", limit: 10 });
    expect(out).toEqual({ items: [{ id: "a", version: 1 }], cursor: "c2" });
    const url = new URL(calls[0]?.url ?? "", "http://x");
    expect(url.pathname).toBe("/api/v1/t/acme/sb_party/party");
    expect(JSON.parse(url.searchParams.get("filter") ?? "")).toEqual({ kind: "customer" });
    expect(url.searchParams.get("sort")).toBe("-created_at");
    expect(url.searchParams.get("limit")).toBe("10");
    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.headers["x-sotun"]).toBeUndefined();
  });

  it("sends If-Match on update and delete", async () => {
    const { t, calls } = setup((s) =>
      s.method === "DELETE" ? json(200, { ok: true }) : json(200, { id: "a", version: 4 }),
    );
    const crud = t.api.crud("sb_party", "party");
    expect(await crud.update("a", 3, { name: "x" })).toEqual({ id: "a", version: 4 });
    await crud.delete("a", 4);
    expect(calls[0]).toMatchObject({ method: "PATCH", url: "/api/v1/t/acme/sb_party/party/a", body: { name: "x" } });
    expect(calls[0]?.headers["if-match"]).toBe('"3"');
    expect(calls[1]?.headers["if-match"]).toBe('"4"');
  });

  it("throws the mapped envelope on a 409", async () => {
    const { t } = setup(() => json(409, { code: "stale_version", status: 409 }));
    await expect(t.api.crud("sb_party", "party").update("a", 1, {})).rejects.toBeInstanceOf(SotunError);
  });
});

describe("SessionClient", () => {
  it("logs in, lists and creates workspaces", async () => {
    const t = new SotunTransport({
      fetch: async (url, init) => {
        if (url.endsWith("/auth/login"))
          return json(200, { user: { id: "u", email: "a@b.c", display_name: "A" }, token: "t" });
        if (url.endsWith("/tenants") && init?.method === "POST")
          return json(201, { tenant: { id: "t1", slug: "acme", name: "Acme" }, roles: ["owner"] });
        if (url.endsWith("/tenants"))
          return json(200, { items: [{ tenant: { id: "t1", slug: "acme", name: "Acme" }, roles: ["owner"] }] });
        return json(404, {});
      },
    });
    const login = await t.session.login("a@b.c", "pw");
    expect(login.ok && login.value.user.id).toBe("u");
    const list = await t.session.workspaces();
    expect(list).toEqual({
      ok: true,
      value: [{ workspace: { id: "t1", slug: "acme", name: "Acme" }, roles: ["owner"] }],
    });
    const created = await t.session.createWorkspace("acme", "Acme");
    expect(created.ok && created.value.workspace.slug).toBe("acme");
  });
});
