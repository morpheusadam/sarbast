import { localDayOf } from "@sarbast/ui-kit";
import { useSyncExternalStore } from "react";
import { FX_CODES, fawazUrl } from "./providers/fx";
import { type Fetcher, getJson, marketFetch, pos, rec } from "./providers/http";
import type { MetalPrices } from "./providers/metals";

/**
 * One price per day per series, kept on this device. Series ids are metal codes (XAU...) and
 * currency codes (EUR...). Gold has its own key; everything else shares one.
 */
const GOLD_KEY = "sarbast.market.gold-history";
const OTHER_KEY = "sarbast.market.history";
const MAX_DAYS = 400;
const DAY_MS = 86_400_000;

type Days = Record<string, number>;

let gold: Days | undefined;
let other: Record<string, Days> | undefined;
let version = 0;
const listeners = new Set<() => void>();

function readJson(key: string): unknown {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : undefined;
  } catch {
    return undefined;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or blocked: history then lasts for this session only
  }
}

function loadGold(): Days {
  gold ??= (rec(readJson(GOLD_KEY)) as Days | undefined) ?? {};
  return gold;
}

function loadOther(): Record<string, Days> {
  other ??= (rec(readJson(OTHER_KEY)) as Record<string, Days> | undefined) ?? {};
  return other;
}

function days(series: string): Days {
  if (series === "XAU") return loadGold();
  const all = loadOther();
  return (all[series] ??= {});
}

function prune(d: Days): void {
  const keys = Object.keys(d).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_DAYS))) delete d[k];
}

export function readHistory(series: string): Readonly<Days> {
  return days(series);
}

function put(series: string, date: string, value: number): void {
  const d = days(series);
  d[date] = value;
  prune(d);
}

function flush(): void {
  if (gold) writeJson(GOLD_KEY, gold);
  if (other) writeJson(OTHER_KEY, other);
  version += 1;
  for (const l of listeners) l();
}

export const isoDay = (ms: number): string => localDayOf(ms);

export function daysAgoIso(n: number, now = Date.now()): string {
  return isoDay(now - n * DAY_MS);
}

/** Store today's live prices; the past stays as it was recorded or seeded. */
export function recordLive(
  prices: MetalPrices | undefined,
  rates: Record<string, number> | undefined,
  now = Date.now(),
): void {
  const day = isoDay(now);
  for (const [code, v] of Object.entries(prices ?? {})) if (v !== undefined) put(code, day, v);
  for (const [code, v] of Object.entries(rates ?? {})) put(code, day, v);
  flush();
}

const tried = new Set<string>();
const inFlight = new Set<string>();

function missing(date: string): boolean {
  return days("XAU")[date] === undefined || days("EUR")[date] === undefined;
}

async function seedOne(f: Fetcher, date: string): Promise<void> {
  const usd = rec(rec(await getJson(f, fawazUrl(date)))?.usd);
  if (!usd) throw new Error("no usd block");
  for (const code of ["XAU", "XAG", "XPT", "XPD"]) {
    const perUsd = pos(usd[code.toLowerCase()]);
    if (perUsd !== undefined) put(code, date, 1 / perUsd);
  }
  for (const code of FX_CODES) {
    const v = pos(usd[code.toLowerCase()]);
    if (v !== undefined) put(code, date, v);
  }
}

/** Fill missing past days from the dated keyless snapshots, a few requests at a time, never throwing. */
export async function seedHistory(
  dates: readonly string[],
  f: Fetcher = marketFetch(),
  concurrency = 4,
): Promise<void> {
  const todo = dates.filter((d) => missing(d) && !tried.has(d) && !inFlight.has(d));
  for (const d of todo) inFlight.add(d);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < todo.length) {
      const date = todo[next++]!;
      tried.add(date);
      try {
        await seedOne(f, date);
      } catch {
        // missing snapshot: that day stays empty
      }
      inFlight.delete(date);
      if (++done % 8 === 0) flush();
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker));
  if (todo.length > 0) flush();
}

export function resetHistory(): void {
  gold = undefined;
  other = undefined;
  tried.clear();
  inFlight.clear();
  version += 1;
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Changes whenever history is added; use it to recompute series. */
export function useHistoryVersion(): number {
  return useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );
}
