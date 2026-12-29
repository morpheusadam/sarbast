/**
 * R4: the live-rate list. One ordered list of fiat, crypto and metal items, kept on the company
 * (`company.live_rates`, so every device and user of the company sees the same list) with the device pref
 * `home.live_rates` as the fallback until the company has its own, drives the Home strip and the rate pickers. It never writes `setup.company.currency_rates`.
 * Only what the feeds can quote is in the catalog: any ER-API fiat code listed here, the crypto symbols the
 * crypto provider fetches, and the metals the metals provider fetches.
 */
import { useDevicePref } from "@sarbast/ui-kit";
import { useMemo, useState } from "react";
import { useCoreMutation, useCoreQuery } from "../lib";
import { useShop } from "../shop";
import { CURRENCY_SETS, type CurrencyDef, FIAT_EXTRA, findCurrency } from "./currency-data";
import type { MetalId } from "./market-data";

export type LiveRateKind = "fiat" | "crypto" | "metal";

export interface LiveRateItem {
  code: string;
  kind: LiveRateKind;
  /** Where the number comes from (feed id); left out = the default feed of its kind. */
  source?: string;
  /** Fraction digits shown; left out = the catalog default. */
  decimals?: number;
}

export const LIVE_RATES_PREF = "home.live_rates";

export const METAL_CODES: readonly MetalId[] = ["gold18", "gold24", "silver", "platinum", "palladium", "copper"];

export interface CatalogEntry {
  code: string;
  kind: LiveRateKind;
  /** Catalog key of the display name. */
  nameKey: string;
  decimals: number;
}

const fromDef = (kind: LiveRateKind, d: CurrencyDef): CatalogEntry => ({
  code: d.symbol,
  kind,
  nameKey: d.nameKey,
  decimals: d.decimals,
});

/** Everything a user can add, in display order: fiat, crypto, metals. */
export const LIVE_RATE_CATALOG: readonly CatalogEntry[] = [
  ...CURRENCY_SETS.fiat.map((d) => fromDef("fiat", d)),
  ...FIAT_EXTRA.map((d) => fromDef("fiat", d)),
  ...CURRENCY_SETS.crypto.map((d) => fromDef("crypto", d)),
  ...METAL_CODES.map(
    (id): CatalogEntry => ({ code: id, kind: "metal", nameKey: `core.home.metals.${id}`, decimals: 2 }),
  ),
];

export function catalogEntry(kind: LiveRateKind, code: string): CatalogEntry | undefined {
  return LIVE_RATE_CATALOG.find((e) => e.kind === kind && e.code === code);
}

/** The slice of the country profile the default list needs. */
export interface ProfileCurrencies {
  currency?: string;
  second_currency?: string | null;
}

/**
 * The list a company starts with: the country profile's own currencies (base + second), then USD and EUR,
 * BTC/ETH and the gold and silver metals. Not the whole catalogue; everything else is added in Settings.
 */
export function defaultLiveRates(profile?: ProfileCurrencies | null): LiveRateItem[] {
  const fiat: string[] = [];
  for (const code of [profile?.currency, profile?.second_currency, "USD", "EUR"]) {
    if (code && !fiat.includes(code) && catalogEntry("fiat", code)) fiat.push(code);
  }
  return [
    ...fiat.map((code): LiveRateItem => ({ code, kind: "fiat" })),
    ...["BTC", "ETH"].map((code): LiveRateItem => ({ code, kind: "crypto" })),
    ...(["gold18", "gold24", "silver"] as const).map((id): LiveRateItem => ({ code: id, kind: "metal" })),
  ];
}

/** Reads the stored text; anything broken, unknown or duplicated is dropped. Empty text = the default list. */
export function parseLiveRates(raw: string, profile?: ProfileCurrencies | null): LiveRateItem[] {
  if (raw.trim() === "") return defaultLiveRates(profile);
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return defaultLiveRates(profile);
  }
  if (!Array.isArray(data)) return defaultLiveRates(profile);
  const out: LiveRateItem[] = [];
  for (const row of data as unknown[]) {
    if (typeof row !== "object" || row === null) continue;
    const r = row as Record<string, unknown>;
    if (typeof r.code !== "string" || (r.kind !== "fiat" && r.kind !== "crypto" && r.kind !== "metal")) continue;
    if (!catalogEntry(r.kind, r.code)) continue;
    if (out.some((o) => o.kind === r.kind && o.code === r.code)) continue;
    const item: LiveRateItem = { code: r.code, kind: r.kind };
    if (typeof r.source === "string" && r.source !== "") item.source = r.source;
    if (typeof r.decimals === "number" && Number.isInteger(r.decimals) && r.decimals >= 0 && r.decimals <= 8) {
      item.decimals = r.decimals;
    }
    out.push(item);
  }
  return out;
}

export function serializeLiveRates(items: readonly LiveRateItem[]): string {
  return JSON.stringify(items);
}

const same = (a: LiveRateItem, kind: LiveRateKind, code: string) => a.kind === kind && a.code === code;

export function hasLiveRate(items: readonly LiveRateItem[], kind: LiveRateKind, code: string): boolean {
  return items.some((i) => same(i, kind, code));
}

export function addLiveRate(
  items: readonly LiveRateItem[],
  entry: Pick<CatalogEntry, "kind" | "code">,
): LiveRateItem[] {
  if (hasLiveRate(items, entry.kind, entry.code) || !catalogEntry(entry.kind, entry.code)) return [...items];
  return [...items, { code: entry.code, kind: entry.kind }];
}

export function removeLiveRate(items: readonly LiveRateItem[], kind: LiveRateKind, code: string): LiveRateItem[] {
  return items.filter((i) => !same(i, kind, code));
}

/** Moves the item at `from` to position `to` (drag drop and the move buttons both use this). */
export function moveLiveRate(items: readonly LiveRateItem[], from: number, to: number): LiveRateItem[] {
  const out = [...items];
  if (from < 0 || from >= out.length || to < 0 || to >= out.length || from === to) return out;
  const [it] = out.splice(from, 1);
  out.splice(to, 0, it!);
  return out;
}

export function setLiveRateDecimals(
  items: readonly LiveRateItem[],
  kind: LiveRateKind,
  code: string,
  decimals: number | undefined,
): LiveRateItem[] {
  return items.map((i) => {
    if (!same(i, kind, code)) return i;
    const next: LiveRateItem = { code: i.code, kind: i.kind };
    if (i.source !== undefined) next.source = i.source;
    if (decimals !== undefined) next.decimals = decimals;
    return next;
  });
}

/** The feeds a fiat row can quote from; "" = the default feed of its kind. */
export const FIAT_SOURCES = ["er_api", "iran_market"] as const;

export function setLiveRateSource(
  items: readonly LiveRateItem[],
  kind: LiveRateKind,
  code: string,
  source: string | undefined,
): LiveRateItem[] {
  return items.map((i) => {
    if (!same(i, kind, code)) return i;
    const next: LiveRateItem = { code: i.code, kind: i.kind };
    if (source) next.source = source;
    if (i.decimals !== undefined) next.decimals = i.decimals;
    return next;
  });
}

/** Catalog entries matching the text in the code or in the name the caller resolves (accent/case blind). */
export function searchCatalog(query: string, nameOf: (e: CatalogEntry) => string): CatalogEntry[] {
  const q = query.trim().toLowerCase();
  if (q === "") return [...LIVE_RATE_CATALOG];
  return LIVE_RATE_CATALOG.filter((e) => e.code.toLowerCase().includes(q) || nameOf(e).toLowerCase().includes(q));
}

/** The Home currencies widget rows for one mode: list order and decimals; falls back to the built-in set when empty. */
export function resolveCurrencySet(mode: "fiat" | "crypto", items: readonly LiveRateItem[]): CurrencyDef[] {
  const rows: CurrencyDef[] = [];
  for (const i of items) {
    if (i.kind !== mode) continue;
    const def = findCurrency(i.code);
    if (def) rows.push(i.decimals === undefined ? def : { ...def, decimals: i.decimals });
  }
  return rows.length > 0 ? rows : [...CURRENCY_SETS[mode]];
}

/** Metal ids in list order for the Home metals widget; null = no metal chosen, show every metal. */
export function metalOrder(items: readonly LiveRateItem[]): MetalId[] | null {
  const ids = items.filter((i) => i.kind === "metal").map((i) => i.code as MetalId);
  return ids.length > 0 ? ids : null;
}

/** Fiat codes of the list, usable as document currency choices (the list itself never sets a rate). */
export function liveRateFiatCodes(items: readonly LiveRateItem[]): string[] {
  return items.filter((i) => i.kind === "fiat").map((i) => i.code);
}

/**
 * The company's live-rate list, falling back to this device's pref while the company has none.
 * A change is saved on the company and mirrored to the device pref, so an offline or older server keeps working.
 */
export function useLiveRates(): [LiveRateItem[], (items: readonly LiveRateItem[]) => void] {
  const [deviceRaw, setDeviceRaw] = useDevicePref<string>(LIVE_RATES_PREF, "");
  const settings = useCoreQuery("core.settings.get", {}).data;
  const save = useCoreMutation("core.settings.save");
  const companyRaw = settings?.company.live_rates ?? "";
  // The value just chosen, shown until the saved company value arrives.
  // It stops applying once the company value changes from the one it was chosen against.
  const [pending, setPending] = useState<{ text: string; base: string } | null>(null);
  const raw = pending && pending.base === companyRaw ? pending.text : companyRaw !== "" ? companyRaw : deviceRaw;
  const profile = settings?.profile;
  // a shop only needs rates for the currencies of its documents
  const shop = useShop();
  const items = useMemo(
    () => parseLiveRates(raw, profile).filter((i) => !shop || i.kind === "fiat"),
    [raw, profile, shop],
  );
  return [
    items,
    (next) => {
      const text = serializeLiveRates(next);
      setPending({ text, base: companyRaw });
      setDeviceRaw(text);
      if (settings) save.mutate({ section: "company", value: { ...settings.company, live_rates: text } });
    },
  ];
}
