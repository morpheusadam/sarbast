import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

const t = () => new MockTransport({ latencyMs: 0, now: () => new Date(2026, 11, 2, 10, 0, 0) });
type Page = {
  items: { id: string; at: string; user_id?: string; kind?: string; doc_id?: string }[];
  next_before_id: string | null;
};
async function list(mt: MockTransport, input: unknown): Promise<Page> {
  const r = await mt.call("core.audit.list", input);
  if (!r.ok) throw new Error(r.error?.code ?? "failed");
  return r.value as Page;
}

describe("mock core.audit.list matches sb_setup.audit.list", () => {
  it("pages newest first by cursor, with no overlap", async () => {
    const mt = t();
    const a = await list(mt, { limit: 10 });
    expect(a.items).toHaveLength(10);
    expect(a.next_before_id).toBeTruthy();
    const b = await list(mt, { limit: 10, before_id: a.next_before_id });
    const ids = new Set(a.items.map((i) => i.id));
    expect(b.items.every((i) => !ids.has(i.id))).toBe(true);
    const times = [...a.items, ...b.items].map((i) => i.at);
    expect([...times].sort().reverse()).toEqual(times);
  });

  it("filters by user, kind, document id and day range", async () => {
    const mt = t();
    const all = await list(mt, { limit: 200 });
    const doc = all.items.find((i) => i.doc_id)!;
    const byDoc = await list(mt, { doc_id: doc.doc_id });
    expect(byDoc.items.length).toBeGreaterThan(0);
    expect(byDoc.items.every((i) => i.doc_id === doc.doc_id)).toBe(true);
    const byKind = await list(mt, { kind: doc.kind, limit: 200 });
    expect(byKind.items.every((i) => i.kind === doc.kind)).toBe(true);
    const byUser = await list(mt, { user_id: "usr-1", limit: 200 });
    expect(byUser.items.every((i) => i.user_id === "usr-1")).toBe(true);
    const day = doc.at.slice(0, 10);
    const byDay = await list(mt, { from: day, to: day, limit: 200 });
    expect(byDay.items.every((i) => i.at.slice(0, 10) === day)).toBe(true);
    const none = await list(mt, { doc_id: "no-such-document" });
    expect(none.items).toEqual([]);
    expect(none.next_before_id).toBeNull();
  });
});
