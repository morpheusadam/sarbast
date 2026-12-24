import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

type Item = { id: string; kind: string; code: string; status: string };

describe("bulk approval", () => {
  it("approves every open approval of one rule and nothing else", async () => {
    const mt = new MockTransport({ latencyMs: 0, now: () => new Date(2026, 11, 2, 10, 0, 0) });
    const before = await mt.call("core.inbox.list", {});
    if (!before.ok) throw new Error("list failed");
    const code = (before.value as Item[]).find((i) => i.kind === "approval" && i.status === "open")?.code;
    expect(code).toBeTruthy();
    const openOf = (rows: Item[], c: string) => rows.filter((i) => i.status === "open" && i.code === c).length;
    const had = openOf(before.value as Item[], code as string);
    const otherOpen = (before.value as Item[]).filter((i) => i.status === "open" && i.code !== code).length;

    const r = await mt.call("core.inbox.resolve_many", { code: code as string, decision: "done" });
    if (!r.ok) throw new Error("bulk failed");
    expect((r.value as { resolved: number }).resolved).toBe(had);

    const after = await mt.call("core.inbox.list", {});
    if (!after.ok) throw new Error("list failed");
    expect(openOf(after.value as Item[], code as string)).toBe(0);
    expect((after.value as Item[]).filter((i) => i.status === "open" && i.code !== code).length).toBe(otherOpen);

    const again = await mt.call("core.inbox.resolve_many", { code: code as string, decision: "done" });
    if (!again.ok) throw new Error("bulk again failed");
    expect((again.value as { resolved: number }).resolved).toBe(0);
  });
});
