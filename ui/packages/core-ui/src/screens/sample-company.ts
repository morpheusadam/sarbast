import type { KeyValueStore } from "./import-mapping";

/** Slug prefix that marks a company as a sample ("demo-<id>"). */
export const SAMPLE_PREFIX = "demo-";

/**
 * Which companies of this login are sample companies, which were deleted (soft: hidden, data kept),
 * and which one still has to be filled with demo data. Kept per device.
 */
export interface SampleState {
  slugs: string[];
  hidden: string[];
  /** Slug waiting for its demo data (set when the sample is created, cleared once filled). */
  seed: string | null;
  /** The day the demo data is dated from, so a fill that was cut short repeats itself. */
  day?: string;
}

const KEY = "sarbast.sample";
const EMPTY: SampleState = { slugs: [], hidden: [], seed: null };

export function loadSample(store: KeyValueStore): SampleState {
  try {
    const raw = store.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as Partial<SampleState>) : {};
    return {
      slugs: Array.isArray(v.slugs) ? v.slugs : [],
      hidden: Array.isArray(v.hidden) ? v.hidden : [],
      seed: typeof v.seed === "string" ? v.seed : null,
      ...(typeof v.day === "string" ? { day: v.day } : {}),
    };
  } catch {
    return { ...EMPTY };
  }
}
export function saveSample(store: KeyValueStore, s: SampleState): void {
  store.setItem(KEY, JSON.stringify(s));
}

/** A company is a sample when it was registered as one or its slug carries the demo prefix. */
export function isSample(s: SampleState, slug: string): boolean {
  return s.slugs.includes(slug) || slug.startsWith(SAMPLE_PREFIX);
}
export function markSample(s: SampleState, slug: string, day: string): SampleState {
  return { ...s, slugs: s.slugs.includes(slug) ? s.slugs : [...s.slugs, slug], seed: slug, day };
}
export function seeded(s: SampleState): SampleState {
  return { ...s, seed: null };
}
/** Soft delete: the sample disappears from the lists, nothing is removed. */
export function hideSample(s: SampleState, slug: string): SampleState {
  return {
    ...s,
    hidden: s.hidden.includes(slug) ? s.hidden : [...s.hidden, slug],
    seed: s.seed === slug ? null : s.seed,
  };
}
export function visibleCompanies<T extends { slug: string }>(list: readonly T[], s: SampleState): T[] {
  return list.filter((c) => !s.hidden.includes(c.slug));
}

export interface DemoParty {
  id: string;
  kind: "customer" | "supplier";
  side: "owes_us" | "we_owe";
  /** Whole units of the base currency. */
  units: number;
}
/** The demo contacts and their opening balances; names come from the catalog (`core.sample.party.<id>`). */
export const DEMO_PARTIES: readonly DemoParty[] = [
  { id: "customer_a", kind: "customer", side: "owes_us", units: 1200 },
  { id: "customer_b", kind: "customer", side: "owes_us", units: 450 },
  { id: "supplier_a", kind: "supplier", side: "we_owe", units: 800 },
];
/** Opening lines for the demo contacts; amounts are minor units of a currency with `scale` decimals. */
export function demoLines(ids: ReadonlyMap<string, string>, scale: number) {
  const f = 10n ** BigInt(Math.max(0, scale));
  return DEMO_PARTIES.flatMap((p) => {
    const party_id = ids.get(p.id);
    return party_id ? [{ party_id, side: p.side, amount_minor: String(BigInt(p.units) * f) }] : [];
  });
}
