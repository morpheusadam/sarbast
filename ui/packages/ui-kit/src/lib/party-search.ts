/**
 * Person search, the parts that need no screen: how many letters to wait for, and a runner that
 * debounces typing and drops every answer but the newest.
 */
import { getDevicePref, useDevicePref } from "./device-prefs";

/** How many letters the box waits for, by how many people there are in total. */
export interface PartyTiers {
  /** Up to this many people the list is small. */
  smallMax: number;
  /** Up to this many people the list is medium; more is large. */
  midMax: number;
  /** Letters to type before a small, medium and large list searches. */
  small: number;
  mid: number;
  large: number;
}
export const DEFAULT_TIERS: PartyTiers = { smallMax: 100, midMax: 1000, small: 1, mid: 2, large: 3 };
/** Device preference names of the tiers (Settings, «Person search»). */
export const PARTY_SEARCH_PREF = {
  smallMax: "partySearch.smallMax",
  midMax: "partySearch.midMax",
  small: "partySearch.small",
  mid: "partySearch.mid",
  large: "partySearch.large",
} as const;
/** Letters to wait for. An unknown total is treated as a medium list. */
export function minCharsFor(total: number | null, tiers: PartyTiers = DEFAULT_TIERS): number {
  if (total === null) return tiers.mid;
  if (total <= tiers.smallMax) return tiers.small;
  if (total <= tiers.midMax) return tiers.mid;
  return tiers.large;
}
/** The tiers set on this device. */
export function usePartyTiers(): PartyTiers {
  const [smallMax] = useDevicePref(PARTY_SEARCH_PREF.smallMax, DEFAULT_TIERS.smallMax);
  const [midMax] = useDevicePref(PARTY_SEARCH_PREF.midMax, DEFAULT_TIERS.midMax);
  const [small] = useDevicePref(PARTY_SEARCH_PREF.small, DEFAULT_TIERS.small);
  const [mid] = useDevicePref(PARTY_SEARCH_PREF.mid, DEFAULT_TIERS.mid);
  const [large] = useDevicePref(PARTY_SEARCH_PREF.large, DEFAULT_TIERS.large);
  return { smallMax, midMax, small, mid, large };
}
export function readPartyTiers(): PartyTiers {
  return {
    smallMax: getDevicePref(PARTY_SEARCH_PREF.smallMax, DEFAULT_TIERS.smallMax),
    midMax: getDevicePref(PARTY_SEARCH_PREF.midMax, DEFAULT_TIERS.midMax),
    small: getDevicePref(PARTY_SEARCH_PREF.small, DEFAULT_TIERS.small),
    mid: getDevicePref(PARTY_SEARCH_PREF.mid, DEFAULT_TIERS.mid),
    large: getDevicePref(PARTY_SEARCH_PREF.large, DEFAULT_TIERS.large),
  };
}

export interface RunnerState<T> {
  /** `short`: fewer letters than needed, nothing is asked. */
  status: "idle" | "short" | "loading" | "ready" | "error";
  items: T[];
  total: number;
  /** The trimmed text the state is about. */
  query: string;
  /** Letters needed when the text was typed. */
  need: number;
}
export const IDLE: RunnerState<never> = { status: "idle", items: [], total: 0, query: "", need: 0 };

/**
 * Runs one search at a time. An empty box asks at once (the people used last); typed text asks after
 * `debounceMs` of quiet and only when it has `minChars()` letters. A newer text cancels the older one.
 */
export class SearchRunner<T> {
  state: RunnerState<T> = IDLE;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private ctl: AbortController | undefined;
  private seq = 0;
  constructor(
    private opts: {
      search: (query: string, signal: AbortSignal) => Promise<{ items: T[]; total: number }>;
      minChars: () => number;
      debounceMs: number;
      onChange: (state: RunnerState<T>) => void;
    },
  ) {}
  /** Swaps the callbacks (the caller's latest props) without a new runner. */
  configure(patch: Partial<SearchRunner<T>["opts"]>): void {
    this.opts = { ...this.opts, ...patch };
  }
  private set(next: RunnerState<T>) {
    this.state = next;
    this.opts.onChange(next);
  }
  /** The text changed. */
  query(raw: string): void {
    const query = raw.trim();
    // the recent people are already on their way: asking again would only throw that answer away
    // a cancelled call (an effect run twice) leaves no `ctl`, so it is asked again
    if (query === "" && this.state.query === "" && this.state.status === "loading" && this.ctl) return;
    this.cancel();
    const need = this.opts.minChars();
    if (query !== "" && Array.from(query).length < need) {
      this.set({ status: "short", items: [], total: 0, query, need });
      return;
    }
    this.set({ ...this.state, status: "loading", query, need });
    const run = () => {
      const mine = ++this.seq;
      const ctl = new AbortController();
      this.ctl = ctl;
      this.opts
        .search(query, ctl.signal)
        .then((r) => {
          if (mine === this.seq) this.set({ status: "ready", items: r.items, total: r.total, query, need });
        })
        .catch(() => {
          if (mine === this.seq) this.set({ status: "error", items: [], total: 0, query, need });
        });
    };
    if (query === "") run();
    else this.timer = setTimeout(run, this.opts.debounceMs);
  }
  /** Drops the waiting call and ignores the one in flight. */
  cancel(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.ctl?.abort();
    this.ctl = undefined;
    this.seq += 1;
  }
}
