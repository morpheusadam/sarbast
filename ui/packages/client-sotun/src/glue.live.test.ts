import { beforeAll, describe, expect, it } from "vitest";
import { inject } from "vitest";
import { loggedInTransport } from "../live/fixture.ts";
import type { SotunTransport } from "./transport";

describe("glue, against a real sarbast-server", () => {
  let t: SotunTransport;
  beforeAll(async () => {
    t = await loggedInTransport();
  });

  it("serves /healthz outside /api", async () => {
    const r = await fetch(`${inject("sotunLive").origin}/healthz`);
    expect(r.ok).toBe(true);
    expect(await r.json()).toMatchObject({ ok: true });
  });

  it("knows who is logged in and which workspaces exist", async () => {
    const me = await t.session.me();
    expect(me.ok && me.value.user.email).toBe(inject("sotunLive").email);
    const ws = await t.session.workspaces();
    expect(ws.ok && ws.value.map((w) => w.workspace.slug)).toContain(inject("sotunLive").slug);
  });

  it("pings the engine and every area package", async () => {
    const ping = await t.call("sotun.system.ping", {});
    expect(ping).toMatchObject({ ok: true, value: { pong: true } });
    for (const area of ["party", "ledger", "setup", "stock", "trade", "money", "gold"]) {
      const r = await t.call(`sb_${area}.health.ping`, {});
      expect(r, area).toMatchObject({ ok: true, value: { ok: true, area } });
    }
  });

  it("core.system.hello answers from the workspace", async () => {
    const r = await t.call("core.system.hello", {});
    expect(r).toMatchObject({ ok: true, value: { sample_amount: { unit: "IQD" } } });
  });

  it("answers not_implemented for a UI id no adapter serves", async () => {
    const r = await t.call("core.example.unknown", {});
    expect(r).toMatchObject({ ok: false, error: { code: "not_implemented" } });
    const missing = await t.call("sb_ledger.report.trial_balance", {});
    expect(missing.ok).toBe(false);
  });

  it("maps a CRUD miss to not_found", async () => {
    await expect(t.api.crud("ledger", "account").get("00000000-0000-0000-0000-000000000000")).rejects.toMatchObject({
      envelope: { code: "not_found" },
    });
  });

  it("logs out", async () => {
    const out = await t.session.logout();
    expect(out.ok).toBe(true);
    const me = await t.session.me();
    expect(me).toMatchObject({ ok: false, error: { code: "auth_required" } });
  });
});
