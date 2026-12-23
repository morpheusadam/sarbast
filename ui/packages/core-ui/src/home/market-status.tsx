import { type MessageKey, useFormat, useT } from "@sarbast/i18n";
import type { MarketStatus } from "../market/live";

const key = (k: string) => k as MessageKey;

const SOURCE_LABEL: Record<string, string> = {
  "gold-api": "gold-api.com",
  "metals-dev": "metals.dev",
  metalpriceapi: "metalpriceapi.com",
  "goldapi-io": "goldapi.io",
  "open-er-api": "exchangerate-api.com",
  fawaz: "currency-api",
  "exchangerate-api": "exchangerate-api.com",
  navasan: "navasan.tech",
  binance: "binance.com",
  coingecko: "coingecko.com",
};

const label = (source: string): string => source.split("+").map((s) => SOURCE_LABEL[s] ?? s).join(" + ");

/** Time of day, plus the date when it is not today. */
export function useStamp(): (ms: number) => string {
  const f = useFormat();
  return (ms) => {
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, "0");
    const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const sameDay = d.toDateString() === new Date().toDateString();
    const iso = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    return f.digits(sameDay ? time : `${f.date(iso)} ${time}`);
  };
}

/** One muted line under a widget: updated time, offline notice or sample label. */
export function MarketStatusLine({
  status,
  updatedAt,
  source,
  sampleKey,
}: {
  status: MarketStatus;
  updatedAt: number | undefined;
  source: string | undefined;
  sampleKey: string;
}) {
  const t = useT();
  const stamp = useStamp();
  const time = updatedAt === undefined ? "" : stamp(updatedAt);
  const text =
    status === "sample"
      ? t(key(sampleKey))
      : status === "live"
        ? t(key("core.home.market.live"), { time, source: label(source ?? "") })
        : t(key("core.home.market.stale"), { time });
  return (
    <p className="text-caption text-muted-foreground" data-testid="market-status" data-status={status}>
      {text}
    </p>
  );
}

/** Marker next to a rate the user typed in Settings. */
export function ManualBadge() {
  const t = useT();
  return (
    <span
      className="ms-1.5 inline-flex rounded-sm bg-muted px-1 text-caption font-medium text-muted-foreground"
      title={t("core.home.market.manual_hint")}
      data-testid="manual-badge"
    >
      {t("core.home.market.manual")}
    </span>
  );
}

export function RatesAttribution() {
  const t = useT();
  return (
    <a
      href="https://www.exchangerate-api.com"
      target="_blank"
      rel="noreferrer noopener"
      className="text-caption text-muted-foreground underline-offset-2 hover:underline"
    >
      {t("core.home.market.rates_by")}
    </a>
  );
}
