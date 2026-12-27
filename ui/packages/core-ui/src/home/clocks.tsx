import { useFormat, useLocale, useT, type MessageKey } from "@sarbast/i18n";
import { Card, cn, Input } from "@sarbast/ui-kit";
import { Clock, Pencil, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { exactNow, pcSkewSeconds, useTimeSync, zoneOffset } from "./time-sync";

const STORAGE_KEY = "sarbast.home.clocks";
const DEFAULT_ZONES: [string, string] = ["Asia/Baghdad", "Europe/Istanbul"];

/** Message keys live in src/home/i18n/checklist-clocks.json until the lead merges them into the catalog. */
const k = (key: string) => key as MessageKey;

/** Built-in choices: IANA zone + ISO region (country name comes from Intl.DisplayNames). */
export const ZONES: ReadonlyArray<{ tz: string; region: string }> = [
  { tz: "Asia/Baghdad", region: "IQ" },
  { tz: "Europe/Istanbul", region: "TR" },
  { tz: "Asia/Tehran", region: "IR" },
  { tz: "Asia/Dubai", region: "AE" },
  { tz: "Asia/Riyadh", region: "SA" },
  { tz: "Asia/Kuwait", region: "KW" },
  { tz: "Asia/Qatar", region: "QA" },
  { tz: "Asia/Beirut", region: "LB" },
  { tz: "Asia/Amman", region: "JO" },
  { tz: "Asia/Damascus", region: "SY" },
  { tz: "Asia/Jerusalem", region: "IL" },
  { tz: "Africa/Cairo", region: "EG" },
  { tz: "Africa/Casablanca", region: "MA" },
  { tz: "Africa/Algiers", region: "DZ" },
  { tz: "Africa/Lagos", region: "NG" },
  { tz: "Africa/Johannesburg", region: "ZA" },
  { tz: "Europe/London", region: "GB" },
  { tz: "Europe/Paris", region: "FR" },
  { tz: "Europe/Berlin", region: "DE" },
  { tz: "Europe/Madrid", region: "ES" },
  { tz: "Europe/Rome", region: "IT" },
  { tz: "Europe/Moscow", region: "RU" },
  { tz: "Asia/Karachi", region: "PK" },
  { tz: "Asia/Kabul", region: "AF" },
  { tz: "Asia/Kolkata", region: "IN" },
  { tz: "Asia/Dhaka", region: "BD" },
  { tz: "Asia/Bangkok", region: "TH" },
  { tz: "Asia/Shanghai", region: "CN" },
  { tz: "Asia/Singapore", region: "SG" },
  { tz: "Asia/Tokyo", region: "JP" },
  { tz: "Asia/Seoul", region: "KR" },
  { tz: "Australia/Sydney", region: "AU" },
  { tz: "America/New_York", region: "US" },
  { tz: "America/Chicago", region: "US" },
  { tz: "America/Los_Angeles", region: "US" },
  { tz: "America/Toronto", region: "CA" },
  { tz: "America/Sao_Paulo", region: "BR" },
  { tz: "America/Mexico_City", region: "MX" },
];

function validZone(tz: unknown): tz is string {
  if (typeof tz !== "string") return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function load(): [string, string] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed) && parsed.length === 2 && validZone(parsed[0]) && validZone(parsed[1])) {
      return [parsed[0], parsed[1]];
    }
  } catch {
    /* fall through to defaults */
  }
  return [...DEFAULT_ZONES];
}

function systemZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function cityOf(tz: string): string {
  return (tz.split("/").pop() ?? tz).replace(/_/g, " ");
}

function localeTag(locale: string): string {
  return locale === "ckb" ? "ckb-IQ" : locale;
}

/** Day number of the wall clock in `tz` at `at`, plus the zone's UTC offset in minutes. */
function parts(at: number, tz: string): { day: number; offset: number } {
  const offset = zoneOffset(at, tz);
  return { day: Math.floor((at + offset * 60_000) / 86_400_000), offset };
}

function offsetLabel(minutes: number): string {
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `UTC${sign}${h}${m ? `:${String(m).padStart(2, "0")}` : ""}`;
}

function regionName(region: string, locale: string): string {
  try {
    return new Intl.DisplayNames([localeTag(locale), "en"], { type: "region" }).of(region) ?? region;
  } catch {
    return region;
  }
}

function ZonePicker({
  current,
  onPick,
  onClose,
}: {
  current: string;
  onPick: (tz: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [q, setQ] = useState("");
  const entries = useMemo(() => {
    const list = ZONES.some((z) => z.tz === current) ? ZONES : [{ tz: current, region: "" }, ...ZONES];
    return list.map((z) => ({ ...z, country: z.region ? regionName(z.region, locale) : "", city: cityOf(z.tz) }));
  }, [current, locale]);
  const needle = q.trim().toLowerCase();
  const shown = needle
    ? entries.filter((e) => `${e.country} ${e.city} ${e.tz} ${e.region}`.toLowerCase().includes(needle))
    : entries;

  return (
    <div
      data-testid="clock-picker"
      className="flex flex-col gap-2 rounded-lg border bg-popover p-2 text-popover-foreground shadow-sm"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="flex items-center gap-1.5">
        <Input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("core.home.clocks.search")}
          aria-label={t("core.home.clocks.search")}
          data-testid="clock-search"
          className="h-8 flex-1"
        />
        <button
          type="button"
          aria-label={t("core.home.clocks.cancel")}
          onClick={onClose}
          className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X aria-hidden className="size-4" />
        </button>
      </div>
      <ul className="flex max-h-44 flex-col overflow-y-auto">
        {shown.length === 0 ? (
          <li className="px-2 py-2 text-small text-muted-foreground">{t("core.home.clocks.no_match")}</li>
        ) : (
          shown.map((e) => (
            <li key={e.tz}>
              <button
                type="button"
                data-testid={`clock-option-${e.tz}`}
                onClick={() => onPick(e.tz)}
                className={cn(
                  "flex w-full items-baseline justify-between gap-2 rounded-md px-2 py-1.5 text-start text-body outline-none hover:bg-accent focus-visible:bg-accent",
                  e.tz === current && "bg-accent/60 font-medium",
                )}
              >
                <span>{e.country || e.city}</span>
                {e.country ? <span className="text-small text-muted-foreground">{e.city}</span> : null}
              </button>
            </li>
          ))
        )}
      </ul>
    </div>
  );
}

function ClockFace({
  now,
  tz,
  title,
  subtitle,
  baseDay,
  editable,
  onEdit,
  picking,
  onPick,
  onClosePicker,
  testId,
}: {
  now: number;
  tz: string;
  title: string;
  subtitle?: string;
  baseDay: number;
  editable: boolean;
  onEdit?: () => void;
  picking?: boolean;
  onPick?: (tz: string) => void;
  onClosePicker?: () => void;
  testId: string;
}) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const tag = localeTag(locale);
  const { day, offset } = parts(now, tz);
  // the wall clock of `tz`, shown through UTC so a server-corrected offset applies too
  const date = new Date(now + offset * 60_000);
  const time = f.digits(
    new Intl.DateTimeFormat(tag, {
      timeZone: "UTC",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).format(date),
  );
  const dateText = f.digits(
    new Intl.DateTimeFormat(tag, { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(date),
  );
  const diff = day - baseDay;
  const dayNote = diff === 0 ? "today" : diff > 0 ? "tomorrow" : "yesterday";

  return (
    <div data-testid={testId} className="flex flex-col gap-1.5 rounded-lg bg-muted/40 p-3">
      <div className="flex items-center justify-between gap-2">
        {editable ? (
          <button
            type="button"
            data-testid={`${testId}-city`}
            aria-label={`${t("core.home.clocks.change")}: ${title}`}
            onClick={onEdit}
            className="group -mx-1 inline-flex min-w-0 items-center gap-1.5 rounded-md px-1 text-small font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <span className="truncate">{title}</span>
            <Pencil
              aria-hidden
              className="size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
            />
          </button>
        ) : (
          <span data-testid={`${testId}-city`} className="truncate text-small font-medium">
            {title}
          </span>
        )}
        <span dir="ltr" className="shrink-0 text-small tabular-nums text-muted-foreground">
          {f.digits(offsetLabel(offset))}
        </span>
      </div>
      {picking && onPick && onClosePicker ? (
        <ZonePicker current={tz} onPick={onPick} onClose={onClosePicker} />
      ) : (
        <>
          <div
            dir="ltr"
            data-testid={`${testId}-time`}
            className="text-start text-2xl font-semibold leading-none tabular-nums tracking-tight"
          >
            {time}
          </div>
          <div className="flex items-center justify-between gap-2 text-small text-muted-foreground">
            <span>{dateText}</span>
            <span>{subtitle ?? (diff === 0 ? "" : t(k(`core.home.clocks.${dayNote}`)))}</span>
          </div>
        </>
      )}
    </div>
  );
}

export function ClocksWidget() {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const [zones, setZones] = useState<[string, string]>(load);
  const [picking, setPicking] = useState<0 | 1 | null>(null);
  const [now, setNow] = useState(() => exactNow());
  const sys = useMemo(() => systemZone(), []);

  useEffect(() => {
    const id = window.setInterval(() => setNow(exactNow()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(zones));
    } catch {
      /* ignore */
    }
  }, [zones]);

  const sync = useTimeSync([sys, ...zones]);
  const skewSec = pcSkewSeconds();
  const baseDay = parts(now, sys).day;
  const label = (tz: string) => {
    const z = ZONES.find((x) => x.tz === tz);
    return z ? regionName(z.region, locale) : cityOf(tz);
  };

  function pick(index: 0 | 1, tz: string) {
    setZones((cur) => (index === 0 ? [tz, cur[1]] : [cur[0], tz]));
    setPicking(null);
  }

  return (
    <Card data-testid="widget-clocks" className="flex flex-col gap-3 p-4">
      <h2 className="flex items-center gap-2 text-body font-semibold">
        <Clock aria-hidden className="size-4 text-muted-foreground" />
        {t("core.home.clocks.title")}
        <span
          data-testid="clock-sync"
          data-state={sync}
          className="ms-auto text-small font-normal text-muted-foreground"
        >
          {sync === "synced"
            ? skewSec !== null && Math.abs(skewSec) >= 30
              ? t("core.home.clocks.pc_off", { minutes: f.digits(String(Math.round(Math.abs(skewSec) / 60) || 1)) })
              : t("core.home.clocks.synced")
            : sync === "offline"
              ? t("core.home.clocks.offline")
              : ""}
        </span>
      </h2>
      <div className="grid gap-2.5 md:grid-cols-3">
        <ClockFace
          testId="clock-system"
          now={now}
          tz={sys}
          title={t("core.home.clocks.system")}
          subtitle={cityOf(sys)}
          baseDay={baseDay}
          editable={false}
        />
        {([0, 1] as const).map((i) => (
          <ClockFace
            key={i}
            testId={`clock-${i + 2}`}
            now={now}
            tz={zones[i]}
            title={label(zones[i])}
            baseDay={baseDay}
            editable
            onEdit={() => setPicking(i)}
            picking={picking === i}
            onPick={(tz) => pick(i, tz)}
            onClosePicker={() => setPicking(null)}
          />
        ))}
      </div>
    </Card>
  );
}
