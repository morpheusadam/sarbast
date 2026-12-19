import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

const t = () => new MockTransport({ latencyMs: 0, now: () => new Date(2026, 11, 2, 10, 0, 0) });

async function ok<T>(p: Promise<{ ok: boolean; value?: unknown; error?: { code: string } }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(r.error?.code ?? "failed");
  return r.value as T;
}

const carry = {
  party_balances: true,
  bank_balances: true,
  tags: true,
  cheques: true,
  made_goods: true,
  melted_misc: true,
  coin_stock: true,
  coin_account: true,
  stones: true,
  silver: true,
  platinum: true,
};

const options = (over: Record<string, unknown> = {}) => ({
  scope: "all",
  cutoff: "2026-11-30",
  carry_date: "cutoff_next",
  carry,
  coin_codes: [],
  archive_documents: true,
  archive_work_names: false,
  archive_activity_log: false,
  archive_parties_no_carry: false,
  ...over,
});

async function seed(mt: MockTransport) {
  const made = await ok<{ id: string }>(
    mt.call("core.party.create", { name: "Closing test party", kind: "customer", phone: "", email: "" }),
  );
  const save = (date: string, amount: string) =>
    ok<{ id: string }>(
      mt.call("gold.voucher.save", { party_id: made.id, date, lines: [{ kind: "claim_money", amount_minor: amount }] }),
    );
  const old = await save("2026-11-01", "5000000");
  const fresh = await save("2026-12-01", "1000000");
  return { party: made.id, old: old.id, fresh: fresh.id };
}

describe("closing document (archive, never delete)", () => {
  it("previews what would be archived by the cutoff date", async () => {
    const mt = t();
    await seed(mt);
    const pv = await ok<{ documents: number; party_balances: number; blocked: string[] }>(
      mt.call("gold.closing.preview", options()),
    );
    expect(pv.documents).toBe(1);
    expect(pv.party_balances).toBe(1);
    expect(pv.blocked).toEqual([]);
  });

  it("archives old documents, keeps balances and makes them read-only", async () => {
    const mt = t();
    const s = await seed(mt);
    const before = await ok<unknown>(mt.call("gold.party.balance", { party_id: s.party }));
    const rec = await ok<{ number: string; archived_documents: number; carried_lines: number }>(
      mt.call("gold.closing.apply", options()),
    );
    expect(rec.number).toBe("CL-0001");
    expect(rec.archived_documents).toBe(1);
    expect(rec.carried_lines).toBeGreaterThan(0);
    const list = await ok<{ id: string }[]>(mt.call("gold.voucher.list", {}));
    expect(list.map((v) => v.id)).toEqual([s.fresh]);
    const r = await mt.call("gold.voucher.void", { id: s.old });
    expect(r.ok).toBe(false);
    const after = await ok<unknown>(mt.call("gold.party.balance", { party_id: s.party }));
    expect(after).toEqual(before);
    const rows = await ok<unknown[]>(mt.call("gold.closing.list", {}));
    expect(rows).toHaveLength(1);
  });

  it("refuses to archive parties without carrying while balances are open", async () => {
    const mt = t();
    await seed(mt);
    const pv = await ok<{ blocked: string[] }>(
      mt.call("gold.closing.preview", options({ archive_parties_no_carry: true })),
    );
    expect(pv.blocked).toContain("gold.closing.balance_not_zero");
    const r = await mt.call("gold.closing.apply", options({ archive_parties_no_carry: true }));
    expect(r.ok).toBe(false);
  });

  it("requires a cutoff date", async () => {
    const mt = t();
    const pv = await ok<{ blocked: string[] }>(mt.call("gold.closing.preview", options({ cutoff: "" })));
    expect(pv.blocked).toContain("gold.closing.cutoff_required");
  });

  it("carries only the chosen coins, from the real per-coin stock", async () => {
    const run = async (pick: number[]) => {
      const mt = t();
      const ids: string[] = [];
      for (const name of ["Emami", "Azadi", "Empty"]) {
        const c = await ok<{ id: string }>(
          mt.call("gold.coin.save", { name, weight: "8.133", purity: "900", buy_minor: "500", sell_minor: "600" }),
        );
        ids.push(c.id);
      }
      for (const id of ids.slice(0, 2)) {
        await ok(mt.call("gold.coin.move", { side: "opening", coin_id: id, qty: 5 }));
      }
      const only = { ...Object.fromEntries(Object.keys(carry).map((k) => [k, false])), coin_stock: true };
      const rec = await ok<{ carried_lines: number }>(
        mt.call("gold.closing.apply", options({ carry: only, coin_codes: pick.map((i) => ids[i]) })),
      );
      return rec.carried_lines;
    };
    expect(await run([])).toBe(2);
    expect(await run([0])).toBe(1);
    expect(await run([0, 1])).toBe(2);
    expect(await run([2])).toBe(0);
  });

  it("refuses a closing whose cutoff is not after the last one", async () => {
    const mt = t();
    await seed(mt);
    await ok(mt.call("gold.closing.apply", options()));
    for (const cutoff of ["2026-11-30", "2026-11-01"]) {
      const pv = await ok<{ blocked: string[] }>(mt.call("gold.closing.preview", options({ cutoff })));
      expect(pv.blocked).toEqual(["gold.closing.cutoff_not_after_last"]);
      const r = await mt.call("gold.closing.apply", options({ cutoff }));
      expect(r.ok).toBe(false);
      expect((r as { error?: { code: string } }).error?.code).toBe("gold.closing.cutoff_not_after_last");
    }
    await ok(mt.call("gold.closing.apply", options({ cutoff: "2026-12-15" })));
  });
});
