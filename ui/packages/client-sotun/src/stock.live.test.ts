import { beforeAll, describe, expect, it } from "vitest";
import { loggedInTransport } from "../live/fixture.ts";
import type { SotunTransport } from "./transport";

type Item = { id: string; code: string; name: string; on_hand: string };
type Count = { id: string; lines: { item_id: string; expected: string; counted: string | null }[] };

/** Stock adapters against a real sarbast-server. The live workspace has no books, so the count
 * posted here moves a cost-0 item (no journal entry is needed). */
describe("stock adapters, live", () => {
  let t: SotunTransport;
  const code = `LV-${Date.now()}`;
  let item: Item;
  beforeAll(async () => {
    t = await loggedInTransport();
  });

  it("creates an item and lists it", async () => {
    const r = await t.call("core.item.create", { name: `Live item ${code}`, code, unit: "piece", price_minor: "2500" });
    expect(r).toMatchObject({ ok: true, value: { code, on_hand: "0", price: { minor: "2500" } } });
    item = (r.ok ? r.value : {}) as Item;
    const list = await t.call("core.item.list", {});
    expect(list.ok && (list.value as Item[]).some((i) => i.code === code)).toBe(true);
    const dup = await t.call("core.item.create", { name: "Other", code });
    expect(!dup.ok && dup.error.issues[0]?.code).toBe("item.code_taken");
  });

  it("posts a stock count, then the stock and the moves follow", async () => {
    const before = await t.call("core.stockcount.get", {});
    expect(before.ok).toBe(true);
    const line = before.ok ? (before.value as Count).lines.find((l) => l.item_id === item.id) : undefined;
    expect(line?.expected).toBe("0");
    const saved = await t.call("core.stockcount.save", { lines: [{ item_id: item.id, counted: "4" }], post: true });
    expect(saved).toMatchObject({ ok: true, value: { ok: true } });
    const list = await t.call("core.item.list", {});
    const now = list.ok ? (list.value as Item[]).find((i) => i.id === item.id) : undefined;
    expect(now?.on_hand).toBe("4");
    const moves = await t.call("core.stock.moves", {});
    const mine = moves.ok
      ? (moves.value as { item_id: string; kind: string; qty: string }[]).filter((m) => m.item_id === item.id)
      : [];
    expect(mine).toContainEqual(expect.objectContaining({ kind: "adjust", qty: "4" }));
  });

  it("previews and imports items through core.import", async () => {
    const text = `name,code,price\nLive import ${code},${code}-I,100\nNo code dup,${code},5`;
    const pre = await t.call("core.import.preview", { target: "items", text });
    expect(pre).toMatchObject({ ok: true, value: { target: "items" } });
    const done = await t.call("core.import.commit", { target: "items", text });
    expect(done).toMatchObject({ ok: true, value: { imported: 1 } });
  });

  it("refuses an unknown import target", async () => {
    const r = await t.call("core.import.preview", { target: "nope", text: "a" });
    expect(!r.ok && r.error.issues[0]?.path).toBe("target");
  });
});
