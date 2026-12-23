const KEY = "sarbast.market.cache";

export type CacheName = "metals" | "fx" | "crypto";

interface Entry {
  at: number;
  data: unknown;
}

function readAll(): Partial<Record<CacheName, Entry>> {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : undefined;
    return typeof parsed === "object" && parsed !== null ? (parsed as Partial<Record<CacheName, Entry>>) : {};
  } catch {
    return {};
  }
}

/** Last good value of one price group, as stored by a previous visit (shown as stale until refreshed). */
export function readCache<T>(name: CacheName): T | undefined {
  const e = readAll()[name];
  return e && typeof e.at === "number" && e.data ? (e.data as T) : undefined;
}

export function writeCache(name: CacheName, data: unknown): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify({ ...readAll(), [name]: { at: Date.now(), data } }));
  } catch {
    // storage full or blocked: the next visit starts from sample data
  }
}
