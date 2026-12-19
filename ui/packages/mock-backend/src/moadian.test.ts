import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

const t = () => new MockTransport({ latencyMs: 0, now: () => new Date(2026, 11, 2, 10, 0, 0) });

async function ok<T>(p: Promise<{ ok: boolean; value?: unknown; error?: { code: string } }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(r.error?.code ?? "failed");
  return r.value as T;
}

type Sent = { id: string; status: string; event: string; reference: string; errors: { code: string }[] };

/** A posted sale for a buyer with this name; the fake portal reads its markers from the name. */
async function sale(mt: MockTransport, buyer: string) {
  const party = await ok<{ id: string }>(mt.call("core.party.create", { name: buyer, kind: "customer", phone: "", email: "" }));
  const items = await ok<{ id: string }[]>(mt.call("core.item.list", {}));
  const made = await ok<{ id: string }>(
    mt.call("core.invoice.save", {
      kind: "sale",
      party_id: party.id,
      date: "2026-12-02",
      due_date: null,
      notes: "",
      post: true,
      lines: [{ item_id: items[0]!.id, qty: "1", unit_price_minor: "100000", discount_minor: "0" }],
    }),
  );
  return made.id;
}

describe("Moadian fake gateway (mock twin)", () => {
  it("sends a sale and the fake accepts it, with an ordered log", async () => {
    const mt = t();
    await ok(mt.call("core.einvoice.set_settings", { memory_id: "a1b2c3", economic_code: "14001234567" }));
    const id = await sale(mt, "Plain Buyer");
    const sent = await ok<Sent>(mt.call("core.einvoice.send", { invoice_id: id }));
    expect(sent).toMatchObject({ status: "accepted", event: "accepted", errors: [] });
    expect(sent.reference).toMatch(/^FAKE-A1B2C3/);
    const log = await ok<{ events: { event: string }[] }>(mt.call("core.einvoice.events", { id: sent.id }));
    expect(log.events.map((e) => e.event)).toEqual(["queued", "sent", "accepted"]);
  });

  it("keeps the errors of a rejection and retries as a new record", async () => {
    const mt = t();
    const id = await sale(mt, "FAKE-REJECT Buyer");
    const first = await ok<Sent>(mt.call("core.einvoice.send", { invoice_id: id }));
    expect(first).toMatchObject({ status: "rejected", errors: [{ code: "FAKE-001" }] });
    const again = await ok<Sent>(mt.call("core.einvoice.retry", { id: first.id }));
    expect(again.id).not.toBe(first.id);
    const list = await ok<{ rows: { id: string; status: string }[] }>(mt.call("core.einvoice.list", {}));
    expect(list.rows.filter((r) => r.status === "rejected")).toHaveLength(2);
    // the old record is never rewritten
    const old = await ok<{ events: { event: string }[] }>(mt.call("core.einvoice.events", { id: first.id }));
    expect(old.events.map((e) => e.event)).toEqual(["queued", "sent", "rejected"]);
  });

  it("resolves a pending answer by inquiry and re-sends after a transport error", async () => {
    const mt = t();
    const pending = await ok<Sent>(mt.call("core.einvoice.send", { invoice_id: await sale(mt, "FAKE-PENDING Buyer") }));
    expect(pending.status).toBe("sent");
    const done = await ok<Sent>(mt.call("core.einvoice.inquire", { id: pending.id }));
    expect(done.status).toBe("accepted");
    const failed = await ok<Sent>(mt.call("core.einvoice.send", { invoice_id: await sale(mt, "FAKE-FAIL Buyer") }));
    expect(failed).toMatchObject({ status: "sent", event: "error" });
    const resent = await ok<Sent>(mt.call("core.einvoice.retry", { id: failed.id }));
    expect(resent.id).toBe(failed.id);
  });

  it("refuses live mode while no real gateway exists", async () => {
    const mt = t();
    await ok(mt.call("core.einvoice.set_settings", { memory_id: "a1b2c3", economic_code: "14001234567", test_mode: false }));
    const r = await mt.call("core.einvoice.send", { invoice_id: await sale(mt, "Plain Buyer") });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("einvoice.live_unavailable");
  });
});
