import { beforeEach, describe, expect, it } from "vitest";
import { liveFiatRow, liveGoldSeries } from "./derive";
import { readHistory, recordLive, resetHistory, seedHistory } from "./history";
import type { Fetcher } from "./providers/http";

const NOW = Date.UTC(2026, 11, 23, 12);

beforeEach(() => {
  localStorage.clear();
  resetHistory();
});

describe("history", () => {
  it("records one live gold point per day under the gold-history key", () => {
    recordLive({ XAU: 4000 }, { EUR: 0.9 }, NOW);
    recordLive({ XAU: 4010 }, undefined, NOW + 1000);
    expect(readHistory("XAU")).toEqual({ "2026-12-23": 4010 });
    expect(JSON.parse(localStorage.getItem("sarbast.market.gold-history") ?? "{}")).toEqual({ "2026-12-23": 4010 });
    expect(readHistory("EUR")["2026-12-23"]).toBe(0.9);
  });

  it("seeds past days from dated snapshots without throwing on failures", async () => {
    const f: Fetcher = (url) =>
      Promise.resolve(
        url.includes("@2026-12-20")
          ? new Response(JSON.stringify({ usd: { xau: 0.00025, eur: 0.92 } }))
          : new Response("no", { status: 404 }),
      );
    await seedHistory(["2026-12-20", "2026-12-19"], f);
    expect(readHistory("XAU")["2026-12-20"]).toBeCloseTo(4000);
    expect(readHistory("EUR")["2026-12-20"]).toBe(0.92);
    expect(readHistory("XAU")["2026-12-19"]).toBeUndefined();
  });

  it("builds a gold series only once two days are known", () => {
    expect(liveGoldSeries("1w", "ounce", 4000, NOW)).toEqual([]);
    recordLive({ XAU: 3900 }, undefined, NOW - 86_400_000);
    const s = liveGoldSeries("1w", "ounce", 4000, NOW);
    expect(s.map((p) => p.price)).toEqual([3900, 4000]);
  });

  it("fiat rows: manual rows have no series, others get change versus the last day", () => {
    recordLive(undefined, { IQD: 1300 }, NOW - 86_400_000);
    const rates = { IQD: 1313 };
    const auto = liveFiatRow("IQD", rates, new Set(), NOW);
    expect(auto?.manual).toBe(false);
    expect(auto?.change24h).toBeCloseTo(1, 5);
    const manual = liveFiatRow("IQD", rates, new Set(["IQD"]), NOW);
    expect(manual).toMatchObject({ manual: true, change24h: null, series: undefined });
  });
});
