import { readFileSync } from "node:fs";
import { type APIRequestContext, expect } from "@playwright/test";
import { ACCOUNT_FILE } from "./global-setup";

/**
 * What the specs put in the workspace before they open a screen. The company, its currencies, series,
 * edition and first cash box come from the setup wizard's own command (global-setup.ts); the server
 * seeds system accounts and periods itself. Chart and stock writes go through capabilities only: raw
 * writes to those tables are forbidden for every role.
 */
export const slug = () => (JSON.parse(readFileSync(ACCOUNT_FILE, "utf8")) as { slug: string }).slug;
export const HEADERS = { "x-sotun": "1", "content-type": "application/json" };

const octet = () => Math.floor(Math.random() * 250) + 1;
/** Headers of a spec that signs up its own account: a client address of its own (sign-ups are limited per address). */
export const newClient = () => ({ "x-sotun": "1", "x-forwarded-for": `10.${octet()}.${octet()}.${octet()}` });

/** Run a capability and answer its value. */
export async function cap<T = Record<string, unknown>>(api: APIRequestContext, id: string, input: unknown): Promise<T> {
  const r = await api.post(`/api/v1/t/${slug()}/cap/${id}`, { headers: HEADERS, data: input });
  expect(r.ok(), await r.text()).toBe(true);
  return (await r.json()) as T;
}

/** A contact by its name, added when missing. */
export async function party(api: APIRequestContext, name: string, kind: "customer" | "supplier"): Promise<string> {
  const all = await cap<{ id: string; name: string }[]>(api, "sb_party.party.list", { kind: "all" });
  const found = all.find((p) => p.name === name);
  return found?.id ?? (await cap<{ id: string }>(api, "sb_party.party.create", { name, kind })).id;
}

/** A cash box by its name, added (with its chart account) when missing. */
export async function till(api: APIRequestContext, name: string, unit: string, account_no = ""): Promise<string> {
  const all = await cap<{ id: string; name: string }[]>(api, "sb_money.account.list", {});
  const found = all.find((a) => a.name === name);
  if (found) return found.id;
  const units = await cap<{ id: string; code: string }[]>(api, "sb_ledger.unit.list", {});
  const unit_id = units.find((u) => u.code === unit)?.id;
  return (await cap<{ id: string }>(api, "sb_money.account.save", { name, kind: "cash", unit_id, account_no })).id;
}

/** A chart account by its code, added when missing. */
export async function account(api: APIRequestContext, code: string, name: string, type: string): Promise<string> {
  const all = await cap<{ id: string; code: string }[]>(api, "sb_ledger.account.list", {});
  const found = all.find((a) => a.code === code);
  return found?.id ?? (await cap<{ id: string }>(api, "sb_ledger.account.save", { code, name, type })).id;
}
