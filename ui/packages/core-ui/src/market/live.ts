import { useEffect, useMemo, useRef, useState } from "react";
import { type CacheName, readCache, writeCache } from "./cache";
import { fetchCrypto, fetchFx, fetchMetals } from "./chain";
import { baseDates } from "./derive";
import { recordLive, seedHistory } from "./history";
import { applyManual, type ManualResult } from "./providers/fx";
import type { CryptoData } from "./providers/crypto";
import type { FxData } from "./providers/fx";
import type { MetalsData } from "./providers/metals";
import { shared } from "./shared";
import { useMarketSettings } from "./use-market-settings";
import type { MarketSettings } from "./types";

/** live = fetched just now; stale = older value kept after a failure or before the first answer; sample = nothing known. */
export type MarketStatus = "live" | "stale" | "sample";

export interface Live<T> {
  data: T | undefined;
  status: MarketStatus;
  /** Epoch ms of the provider's own timestamp. */
  updatedAt: number | undefined;
}

interface Stamped {
  updatedAt: number;
}

function useLive<T extends Stamped>(
  name: CacheName,
  signature: string,
  settings: MarketSettings,
  load: (s: MarketSettings) => Promise<T>,
  onData?: (d: T) => void,
): Live<T> {
  const [state, setState] = useState<{ data: T | undefined; fresh: boolean }>(() => ({
    data: readCache<T>(name),
    fresh: false,
  }));
  const latest = useRef({ settings, load, onData });
  useEffect(() => {
    latest.current = { settings, load, onData };
  });
  const seconds = settings.refreshSeconds;

  useEffect(() => {
    let alive = true;
    const run = () => {
      const { settings: s, load: l } = latest.current;
      shared(`${name}:${signature}`, () => l(s)).then(
        (d) => {
          if (!alive) return;
          writeCache(name, d);
          latest.current.onData?.(d);
          setState({ data: d, fresh: true });
        },
        () => {
          if (alive) setState((prev) => ({ ...prev, fresh: false }));
        },
      );
    };
    run();
    const timer = seconds > 0 ? setInterval(run, seconds * 1000) : undefined;
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
    };
  }, [name, signature, seconds]);

  const status: MarketStatus = state.fresh ? "live" : state.data ? "stale" : "sample";
  return { data: state.data, status, updatedAt: state.data?.updatedAt };
}

export function useMetals(): Live<MetalsData> {
  const s = useMarketSettings();
  return useLive("metals", `${s.metals}:${s.keys[s.metals] ?? ""}`, s, fetchMetals, (d) =>
    recordLive(d.prices, undefined),
  );
}

export function useFx(): Live<FxData> {
  const s = useMarketSettings();
  return useLive("fx", `${s.fx}:${s.keys[s.fx] ?? ""}`, s, fetchFx, (d) => recordLive(undefined, d.rates));
}

export function useCrypto(): Live<CryptoData> {
  const s = useMarketSettings();
  return useLive("crypto", `${s.crypto}:${s.keys[s.crypto] ?? ""}`, s, fetchCrypto);
}

/** Rates with the user's own market rates applied (re-evaluated when Settings change). */
export function useFxRates(fx: Live<FxData>): ManualResult | undefined {
  const { manual } = useMarketSettings();
  return useMemo(() => (fx.data ? applyManual(fx.data.rates, manual) : undefined), [fx.data, manual]);
}

/** Fetch missing past days in the background; widgets recompute through useHistoryVersion. */
export function useHistorySeed(dates: readonly string[]): void {
  const signature = dates.join(",");
  useEffect(() => {
    void seedHistory([...baseDates(), ...signature.split(",").filter(Boolean)]);
  }, [signature]);
}
