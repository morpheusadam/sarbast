/**
 * What the live files put in the shared workspace. Chart, till and party writes go through
 * capabilities: raw writes to those tables are forbidden for every role.
 */
import type { SotunTransport } from "../src/transport";

export async function value<T>(p: Promise<{ ok: true; value: unknown } | { ok: false; error: unknown }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value as T;
}

type Named = { id: string; name: string };

/** A contact by its name, added when missing. */
export async function party(t: SotunTransport, name: string, kind: "customer" | "supplier"): Promise<string> {
  const all = await value<Named[]>(t.call("core.party.list", { kind: "all" }));
  return (
    all.find((p) => p.name === name)?.id ??
    (await value<Named>(t.call("core.party.create", { name, kind } as never))).id
  );
}

/** A cash box or bank account in dinar, added (with its chart account) when missing. */
export async function till(t: SotunTransport, name: string, kind: "cash" | "bank"): Promise<string> {
  const all = await t.api.cap<Named[]>("sb_money.account.list", {});
  const found = all.find((a) => a.name === name);
  if (found) return found.id;
  const units = await t.api.cap<{ id: string; code: string }[]>("sb_ledger.unit.list", {});
  const unit_id = units.find((u) => u.code === "IQD")?.id;
  return (await t.api.cap<Named>("sb_money.account.save", { name, kind, unit_id, account_no: "" })).id;
}

/** A chart account by its code, added when missing. */
export async function account(t: SotunTransport, code: string, name: string, type: string): Promise<string> {
  const all = await t.api.cap<{ id: string; code: string }[]>("sb_ledger.account.list", {});
  const found = all.find((a) => a.code === code);
  return found?.id ?? (await t.api.cap<Named>("sb_ledger.account.save", { code, name, type })).id;
}
