import { useEffect, useState } from "react";

/**
 * Exact time for the clocks widget.
 * - UTC comes from a time server (Cloudflare, then timeapi.io), so a wrong PC clock does not skew the clocks.
 * - Zone rules come from the IANA database built into the app (Intl). timeapi.io is asked for each zone's
 *   current offset; when it disagrees with the built-in rules (e.g. a country changed its time), its offset wins.
 * - Offline, everything falls back to the built-in rules and the PC clock.
 */

const SKEW_KEY = "sarbast.time.skew";
const ZONES_KEY = "sarbast.time.zones";
const SKEW_TTL = 6 * 3600_000;
const ZONE_TTL = 12 * 3600_000;
const TIMEOUT = 6000;

export type SyncState = "pending" | "synced" | "offline";

interface Skew {
  skew: number;
  at: number;
}
interface ZoneCheck {
  /** Offset in minutes reported by the time server. */
  api: number;
  /** Built-in offset in minutes at the moment of the check. */
  builtin: number;
  at: number;
}

let skew: Skew | null = read<Skew>(SKEW_KEY);
let zones: Record<string, ZoneCheck> = read<Record<string, ZoneCheck>>(ZONES_KEY) ?? {};
let state: SyncState = skew && Date.now() - skew.at < SKEW_TTL ? "synced" : "pending";
const listeners = new Set<() => void>();
const inflight = new Set<string>();

function read<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage blocked: keep values for this session */
  }
}

function emit(): void {
  for (const l of listeners) l();
}

async function getText(url: string): Promise<string> {
  const ctl = new AbortController();
  const id = window.setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const res = await fetch(url, { signal: ctl.signal, cache: "no-store" });
    if (!res.ok) throw new Error(String(res.status));
    return await res.text();
  } finally {
    window.clearTimeout(id);
  }
}

/** Server UTC in ms, or null. */
async function serverUtc(): Promise<number | null> {
  try {
    const m = /^ts=(\d+(?:\.\d+)?)$/m.exec(await getText("https://www.cloudflare.com/cdn-cgi/trace"));
    if (m) return Math.round(Number(m[1]) * 1000);
  } catch {
    /* try the next source */
  }
  try {
    const j = JSON.parse(await getText("https://timeapi.io/api/time/current/zone?timeZone=UTC")) as {
      dateTime?: string;
    };
    const ms = j.dateTime ? Date.parse(`${j.dateTime.slice(0, 23)}Z`) : NaN;
    if (Number.isFinite(ms)) return ms;
  } catch {
    /* offline */
  }
  return null;
}

export async function syncClock(): Promise<void> {
  const t0 = Date.now();
  const server = await serverUtc();
  if (server === null) {
    if (state === "pending") state = "offline";
    emit();
    return;
  }
  const t1 = Date.now();
  skew = { skew: server + (t1 - t0) / 2 - t1, at: t1 };
  state = "synced";
  write(SKEW_KEY, skew);
  emit();
}

/** Built-in UTC offset of `tz` at `at`, in minutes. */
export function builtinOffset(at: number, tz: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });
  const p: Record<string, number> = {};
  for (const x of dtf.formatToParts(new Date(at))) if (x.type !== "literal") p[x.type] = Number(x.value);
  const wall = Date.UTC(
    p.year ?? 1970,
    (p.month ?? 1) - 1,
    p.day ?? 1,
    (p.hour ?? 0) % 24,
    p.minute ?? 0,
    p.second ?? 0,
  );
  return Math.round((wall - Math.floor(at / 1000) * 1000) / 60000);
}

export async function checkZone(tz: string): Promise<void> {
  const cur = zones[tz];
  if (inflight.has(tz) || (cur && Date.now() - cur.at < ZONE_TTL)) return;
  inflight.add(tz);
  try {
    const j = JSON.parse(await getText(`https://timeapi.io/api/timezone/zone?timeZone=${encodeURIComponent(tz)}`)) as {
      currentUtcOffset?: { seconds?: number };
    };
    const sec = j.currentUtcOffset?.seconds;
    if (typeof sec === "number" && Number.isFinite(sec)) {
      const at = Date.now();
      zones = { ...zones, [tz]: { api: Math.round(sec / 60), builtin: builtinOffset(at, tz), at } };
      write(ZONES_KEY, zones);
      emit();
    }
  } catch {
    /* offline: built-in rules stay in use */
  } finally {
    inflight.delete(tz);
  }
}

/** Current exact UTC in ms (PC clock corrected by the time server when known). */
export function exactNow(): number {
  return Date.now() + (skew?.skew ?? 0);
}

/** Offset of `tz` at `at` in minutes: built-in rules, unless the time server reported a different one. */
export function zoneOffset(at: number, tz: string): number {
  const builtin = builtinOffset(at, tz);
  const c = zones[tz];
  if (c && c.api !== c.builtin && builtin === c.builtin && at - c.at < ZONE_TTL * 2) return c.api;
  return builtin;
}

/** Seconds the PC clock is off, when known. */
export function pcSkewSeconds(): number | null {
  return skew ? Math.round(skew.skew / 1000) : null;
}

/** Re-renders on sync changes; starts a sync now and every 6 hours. */
export function useTimeSync(tzs: readonly string[]): SyncState {
  const [, bump] = useState(0);
  const key = tzs.join("|");
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    if (!skew || Date.now() - skew.at >= SKEW_TTL) void syncClock();
    const id = window.setInterval(() => void syncClock(), SKEW_TTL);
    return () => {
      listeners.delete(l);
      window.clearInterval(id);
    };
  }, []);
  useEffect(() => {
    for (const tz of key.split("|")) if (tz) void checkZone(tz);
  }, [key]);
  return state;
}
