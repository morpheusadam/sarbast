import { beforeAll, describe, expect, it } from "vitest";
import { loggedInTransport } from "../live/fixture.ts";
import type { SotunTransport } from "./transport";

/** Party adapters against a real sarbast-server: create, list, statement, import. */
describe("party adapters, live", () => {
  let t: SotunTransport;
  const name = `Live Party ${Date.now()}`;
  beforeAll(async () => {
    t = await loggedInTransport();
  });

  it("creates a customer and lists it with a zero balance", async () => {
    const r = await t.call("core.party.create", { name, phone: "0750 111 2233", city: "Erbil" });
    expect(r).toMatchObject({ ok: true, value: { name, kind: "customer", city: "Erbil" } });
    const code = r.ok ? (r.value as { code: string }).code : "";
    expect(code).toMatch(/^C-\d{4}$/);
    const list = await t.call("core.party.list", { kind: "all" });
    expect(list.ok).toBe(true);
    const found = list.ok
      ? (list.value as { name: string; balance: { minor: string } }[]).find((p) => p.name === name)
      : undefined;
    expect(found?.balance.minor).toBe("0");
  });

  it("refuses a taken name as a field error", async () => {
    const r = await t.call("core.party.create", { name: name.toUpperCase() });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.kind).toBe("validation");
      expect(r.error.issues[0]).toMatchObject({ path: "name", code: "party.name_taken" });
    }
  });

  it("shows an empty statement for a new party", async () => {
    const list = await t.call("core.party.list", {});
    const p = list.ok ? (list.value as { id: string; name: string }[]).find((x) => x.name === name) : undefined;
    expect(p).toBeDefined();
    const st = await t.call("core.party.statement", { id: p?.id ?? "" });
    expect(st).toMatchObject({ ok: true, value: { party: { name }, lines: [] } });
  });

  it("previews and imports parties through core.import", async () => {
    const text = `name,phone,city\nLive Import ${Date.now()},07501234567,Duhok\n,0750,Erbil`;
    const pre = await t.call("core.import.preview", { target: "parties", text });
    expect(pre).toMatchObject({ ok: true, value: { target: "parties" } });
    const issues = pre.ok ? (pre.value as { issues: { row: number; code: string }[] }).issues : [];
    expect(issues).toContainEqual(expect.objectContaining({ row: 2, code: "required" }));
    const done = await t.call("core.import.commit", { target: "parties", text });
    expect(done).toMatchObject({ ok: true, value: { imported: 1 } });
  });
});
