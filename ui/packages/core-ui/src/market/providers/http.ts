/** Fetch seam for the market providers: tests inject a stub, the app uses the real fetch. */
export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export function marketFetch(): Fetcher {
  return (input, init) => globalThis.fetch(input, init);
}

const TIMEOUT_MS = 8000;

/** GET a JSON document; throws on network errors, timeouts, non-2xx status and bad JSON. */
export async function getJson(f: Fetcher, url: string, headers?: Record<string, string>): Promise<unknown> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await f(url, { signal: ctl.signal, ...(headers ? { headers } : {}) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

export function rec(v: unknown): Record<string, unknown> | undefined {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

/** A finite number from a number or numeric string, else undefined. */
export function num(v: unknown): number | undefined {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}

/** A finite number above zero (prices and rates), else undefined. */
export function pos(v: unknown): number | undefined {
  const n = num(v);
  return n !== undefined && n > 0 ? n : undefined;
}

/** Unix seconds or an ISO string to epoch milliseconds. */
export function toMs(v: unknown, fallback: number): number {
  if (typeof v === "string" && Number.isNaN(Number(v))) {
    const t = Date.parse(v);
    return Number.isNaN(t) ? fallback : t;
  }
  const n = num(v);
  if (n === undefined || n <= 0) return fallback;
  return n < 1e11 ? n * 1000 : n;
}

export async function settledValues<T>(jobs: Promise<T>[]): Promise<(T | undefined)[]> {
  const out = await Promise.allSettled(jobs);
  return out.map((o) => (o.status === "fulfilled" ? o.value : undefined));
}
