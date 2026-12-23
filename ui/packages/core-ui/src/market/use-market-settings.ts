import { useSyncExternalStore } from "react";
import { DEFAULT_MARKET_SETTINGS, type MarketSettings } from "./types";

/**
 * Price-source settings live on this device only (API keys are personal and never sent to
 * the Sarbast server). Shared by the Settings section and the home dashboard widgets.
 */
const STORAGE_KEY = "sarbast.market.settings";
const listeners = new Set<() => void>();
let cache: MarketSettings | undefined;

const METALS: readonly string[] = ["gold-api", "metals-dev", "metalpriceapi", "goldapi-io"];
const FX: readonly string[] = ["open-er-api", "fawaz", "exchangerate-api", "navasan"];
const CRYPTO: readonly string[] = ["binance", "coingecko"];
const REFRESH: readonly number[] = [0, 30, 60, 300, 900];

function oneOf<T extends string>(v: unknown, allowed: readonly string[], fallback: T): T {
  return typeof v === "string" && allowed.includes(v) ? (v as T) : fallback;
}

/** Keep only string values from a stored object; anything else is dropped. */
function strings(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (v && typeof v === "object" && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v)) if (typeof x === "string") out[k] = x;
  }
  return out;
}

function load(): MarketSettings {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_MARKET_SETTINGS;
    const p = JSON.parse(raw) as Record<string, unknown> | null;
    if (!p || typeof p !== "object") return DEFAULT_MARKET_SETTINGS;
    const d = DEFAULT_MARKET_SETTINGS;
    return {
      metals: oneOf(p.metals, METALS, d.metals),
      fx: oneOf(p.fx, FX, d.fx),
      crypto: oneOf(p.crypto, CRYPTO, d.crypto),
      keys: strings(p.keys),
      manual: strings(p.manual),
      refreshSeconds:
        typeof p.refreshSeconds === "number" && REFRESH.includes(p.refreshSeconds) ? p.refreshSeconds : d.refreshSeconds,
    };
  } catch {
    return DEFAULT_MARKET_SETTINGS;
  }
}

export function readMarketSettings(): MarketSettings {
  cache ??= load();
  return cache;
}

export function saveMarketSettings(next: MarketSettings): void {
  cache = next;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // storage full or blocked: keep the in-memory value for this session
  }
  for (const l of listeners) l();
}

function onStorage(e: StorageEvent): void {
  if (e.key !== STORAGE_KEY && e.key !== null) return;
  cache = undefined;
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  if (listeners.size === 0) globalThis.addEventListener?.("storage", onStorage);
  listeners.add(l);
  return () => {
    listeners.delete(l);
    if (listeners.size === 0) globalThis.removeEventListener?.("storage", onStorage);
  };
}

export function useMarketSettings(): MarketSettings {
  return useSyncExternalStore(subscribe, readMarketSettings, () => DEFAULT_MARKET_SETTINGS);
}
