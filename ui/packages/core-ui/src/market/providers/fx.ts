import { parseNumber } from "@sarbast/ui-kit";
import { type Fetcher, getJson, pos, rec, toMs } from "./http";

/** Currencies the dashboard needs (the six after IRR only feed the dollar index). */
export const FX_CODES = ["EUR", "IQD", "TRY", "AED", "IRR", "JPY", "GBP", "CAD", "SEK", "CHF"] as const;

export interface FxData {
  /** Units of the currency per 1 USD, by upper-case code. */
  rates: Record<string, number>;
  updatedAt: number;
  source: string;
}

function pick(src: Record<string, unknown> | undefined, lower: boolean): Record<string, number> {
  const rates: Record<string, number> = {};
  for (const code of FX_CODES) {
    const v = pos(src?.[lower ? code.toLowerCase() : code]);
    if (v !== undefined) rates[code] = v;
  }
  return rates;
}

function finish(rates: Record<string, number>, updatedAt: number, source: string): FxData {
  if (Object.keys(rates).length === 0) throw new Error(`${source}: no rates`);
  return { rates, updatedAt, source };
}

export async function openErApi(f: Fetcher, now = Date.now()): Promise<FxData> {
  const doc = rec(await getJson(f, "https://open.er-api.com/v6/latest/USD"));
  if (doc?.result !== undefined && doc.result !== "success") throw new Error("open-er-api: not successful");
  return finish(pick(rec(doc?.rates), false), toMs(doc?.time_last_update_unix, now), "open-er-api");
}

export const fawazUrl = (date: string): string =>
  `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${date}/v1/currencies/usd.min.json`;

export async function fawazFx(f: Fetcher, now = Date.now()): Promise<FxData> {
  const doc = rec(await getJson(f, fawazUrl("latest")));
  const day = typeof doc?.date === "string" ? Date.parse(doc.date) : Number.NaN;
  return finish(pick(rec(doc?.usd), true), Number.isNaN(day) ? now : day, "fawaz");
}

export async function exchangerateApi(f: Fetcher, key: string, now = Date.now()): Promise<FxData> {
  const doc = rec(await getJson(f, `https://v6.exchangerate-api.com/v6/${encodeURIComponent(key)}/latest/USD`));
  if (doc?.result !== undefined && doc.result !== "success") throw new Error("exchangerate-api: not successful");
  return finish(pick(rec(doc?.conversion_rates), false), toMs(doc?.time_last_update_unix, now), "exchangerate-api");
}

/** Iran free-market dollar: only the IRR rate (toman x 10); every other currency stays official. */
export async function navasanIrr(f: Fetcher, key: string, now = Date.now()): Promise<FxData> {
  const doc = rec(await getJson(f, `https://api.navasan.tech/latest/?api_key=${encodeURIComponent(key)}`));
  const item = rec(doc?.usd_sell) ?? rec(doc?.usd);
  const toman = pos(item?.value);
  if (toman === undefined) throw new Error("navasan: no usd value");
  return { rates: { IRR: toman * 10 }, updatedAt: toMs(item?.timestamp, now), source: "navasan" };
}

export interface ManualResult {
  rates: Record<string, number>;
  /** Codes whose rate came from the user's own market rate. */
  manual: ReadonlySet<string>;
}

/** A typed street rate (ASCII, Persian or Arabic digits) as a positive number, else undefined. */
export function parsePositiveRate(text: string | undefined): number | undefined {
  const r = parseNumber(String(text ?? ""));
  return r.ok && r.value !== "" ? pos(Number(r.value)) : undefined;
}

/** Replace a rate by the user's market rate when it parses to a positive number. */
export function applyManual(rates: Record<string, number>, manual: Partial<Record<string, string>>): ManualResult {
  const out = { ...rates };
  const used = new Set<string>();
  for (const [code, text] of Object.entries(manual)) {
    const v = parsePositiveRate(text);
    if (v === undefined) continue;
    out[code.toUpperCase()] = v;
    used.add(code.toUpperCase());
  }
  return { rates: out, manual: used };
}
