import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

const t = () => new MockTransport({ latencyMs: 0, now: () => new Date(2026, 11, 2, 10, 0, 0) });

async function ok<T>(p: Promise<{ ok: boolean; value?: unknown; error?: { code: string } }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(r.error?.code ?? "failed");
  return r.value as T;
}

describe("mock core.invoice.convert models club points like the server", () => {
  it("converting a posted sale that redeemed points gives them back and restores the pre-club discount", async () => {
    const mt = t();
    await ok(
      mt.call("core.club.rules_save", {
        enabled: true,
        earn_per: "1000",
        redeem_per: "1000",
        notify: false,
        levels: [],
      }),
    );
    const party = await ok<{ id: string }>(
      mt.call("core.party.create", { name: "Club Buyer", kind: "customer", phone: "", email: "" }),
    );
    const items = await ok<{ id: string }[]>(mt.call("core.item.list", {}));
    const draft = (extra: object) => ({
      kind: "sale",
      party_id: party.id,
      date: "2026-12-02",
      due_date: null,
      notes: "",
      post: true,
      lines: [{ item_id: items[0]!.id, qty: "1", unit_price_minor: "100000", discount_minor: "0" }],
      ...extra,
    });
    const status = () => ok<{ balance: string }>(mt.call("core.club.status", { id: party.id }));
    await ok(mt.call("core.invoice.save", draft({})));
    expect((await status()).balance).toBe("100");

    const second = await ok<{ id: string }>(mt.call("core.invoice.save", draft({ club_redeem_points: "40" })));
    // Server rules: 40 points are worth 40 * 1000 = 40000 minor off, the sale then earns on the net
    // (100000 - 40000) / 1000 = 60 points. A redeeming sale still earns, so 100 - 40 + 60 = 120.
    expect((await status()).balance).toBe("120");

    const copy = await ok<{ id: string }>(mt.call("core.invoice.convert", { id: second.id }));
    expect((await status()).balance).toBe("100"); // earn and redeem of the voided sale are reversed
    const detail = await ok<{ discount: { minor: string } | string; status: string }>(
      mt.call("core.invoice.get", { id: copy.id }),
    );
    expect(detail.status).toBe("draft");
    expect(JSON.stringify(detail.discount)).not.toContain("40");
  });
});
