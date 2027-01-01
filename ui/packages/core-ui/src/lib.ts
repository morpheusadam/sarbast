import { type Period, periodStart as kitPeriodStart } from "@sotun/kit";
import { useRef } from "react";
import { type Attempt, attemptKey } from "./attempt-key";
import { insertPostedDocument } from "./optimistic";
import {
  type Account,
  CapabilityError,
  capCall,
  capQuery,
  type CoreCapabilities,
  type ListKind,
  type DocStatus,
  type DocType,
  type IsoDate,
  isoDate,
  type Money,
  type PayStatus,
  useCoreClient,
} from "@sarbast/client-core";
import {
  baseUnit,
  isMessageKey,
  type MessageKey,
  resolveErrorKey,
  translate,
  useErrorTextFor,
  useFormat,
  useT,
} from "@sarbast/i18n";
import { addDaysIso as addDaysCalendar, getWorkingDate, localToday, type Tone } from "@sarbast/ui-kit";
import {
  keepPreviousData,
  type QueryClient,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

type CoreId = keyof CoreCapabilities & string;

/** Read a core capability through TanStack Query (key = ["cap", id, input]). */
export function useCoreQuery<K extends CoreId>(
  id: K,
  input: CoreCapabilities[K]["input"],
  enabled = true,
  /** Show the last answer while a changed input loads. */
  keep = false,
) {
  const t = useT();
  const base = capQuery(useCoreClient(), id, input);
  // seeded system accounts are stored under an English name or the raw key: show them translated
  const select = id === "core.account.list" ? (data: unknown) => localizeAccounts(data as Account[], t) : undefined;
  return useQuery({ ...base, enabled, select: select as never, placeholderData: keep ? keepPreviousData : undefined });
}

/**
 * Rates from the one central rate service (sb_money.rate.quote) for each foreign unit on a day:
 * the server picks the table row (or its stale fallback), so screens never read the table
 * themselves. `rows` feeds baseFromRate; `stale` lists units whose rate is older than the day.
 */
export function useQuotedRates(units: readonly string[], date: IsoDate) {
  const client = useCoreClient();
  const uniq = [...new Set(units.filter(Boolean))];
  const results = useQueries({
    queries: uniq.map((unit) => ({ ...capQuery(client, "core.rate.quote", { unit, date }) })),
  });
  const rows: { code: string; rate: string; date?: string }[] = [];
  const stale: string[] = [];
  results.forEach((r, i) => {
    const q = r.data as { rate: string | null; rate_date?: string | null; stale?: boolean } | undefined;
    if (!q?.rate) return;
    rows.push({ code: uniq[i] ?? "", rate: q.rate, date: q.rate_date ?? undefined });
    if (q.stale) stale.push(uniq[i] ?? "");
  });
  return { rows, stale, pending: results.some((r) => r.isPending) };
}

/** The table rate of a currency on each of several days; undefined while unknown. */
export function useDayRates(units: readonly string[], days: readonly string[]) {
  const client = useCoreClient();
  const pairs = [...new Set(days.filter(Boolean))].flatMap((day) =>
    [...new Set(units.filter(Boolean))].map((unit) => ({ unit, day })),
  );
  const results = useQueries({
    queries: pairs.map((p) => ({ ...capQuery(client, "core.rate.quote", { unit: p.unit, date: isoDate(p.day) }) })),
  });
  return (unit: string, day: string): string | undefined => {
    const hit = results[pairs.findIndex((p) => p.unit === unit && p.day === day)];
    return (hit?.data as { rate: string | null } | undefined)?.rate ?? undefined;
  };
}

/** The names a system account may carry in report rows: its raw key or the seeded English name. */
export function seedNames(a: Account): string[] {
  const key = a.key ? `core.account.sys.${a.key}` : "";
  return a.key && key && isMessageKey(key) ? [a.key, translate(key, "en")] : [];
}

/** A system account still carrying its seeded name (or its raw key) is shown in the UI language. */
export function localizeAccounts(accounts: readonly Account[], t: (key: MessageKey) => string): Account[] {
  return accounts.map((a) => {
    const key = a.key ? `core.account.sys.${a.key}` : "";
    if (!key || !isMessageKey(key)) return a;
    const seeded = translate(key, "en");
    return a.name === a.key || a.name === seeded ? { ...a, name: t(key) } : a;
  });
}

/** Names of one master list, for input suggestions. */
export function useListNames(kind: ListKind): string[] {
  return (useCoreQuery("core.list.list", {}).data ?? []).filter((x) => x.kind === kind).map((x) => x.name);
}

/**
 * Reads that carry a whole master list or add up the books (slow in a large shop), each with the
 * changes that must see it fresh before they finish: the ones to its own records, so a new item or
 * contact is in the picker when the call returns.
 */
const HEAVY_READS: Partial<Record<string, RegExp>> = {
  "core.item.list": /^core\.(item|barcode|price|import)\./,
  "core.party.list": /^core\.(party|import)\./,
  "core.stock.levels": /^core\.(stock|warehouse)\./,
  "core.warehouse.list": /^core\.warehouse\./,
  "core.home.desk": /^$/,
};

/**
 * Every cached read is stale after a change and is fetched again. The call stays pending only for
 * those its screen reads next; an unrelated heavy read reloads behind it.
 */
export async function refreshAfter(queryClient: QueryClient, mutation: string): Promise<void> {
  // invalidating does not restart a first load: its answer may predate the change and would count as fresh
  await queryClient.cancelQueries({
    queryKey: ["cap"],
    fetchStatus: "fetching",
    predicate: (q) => q.state.data === undefined && q.isActive(),
  });
  const behind = (key: readonly unknown[]) => {
    const own = HEAVY_READS[String(key[1])];
    return own !== undefined && !own.test(mutation);
  };
  void queryClient.invalidateQueries({ queryKey: ["cap"], predicate: (q) => behind(q.queryKey) });
  return queryClient.invalidateQueries({ queryKey: ["cap"], predicate: (q) => !behind(q.queryKey) });
}

/** Mutating call; every success invalidates cached reads so lists refresh. */
export function useCoreMutation<K extends CoreId>(id: K) {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  // one key per form instance and request: a retry or double click reuses it, a confirmed save
  // clears it, so the next request of the same form gets a new key
  const attempt = useRef<Attempt | null>(null);
  return useMutation({
    mutationFn: (input: CoreCapabilities[K]["input"]) => {
      const send = () =>
        capCall(client, id, input, {
          idempotencyKey: attemptKey(attempt, input, () => globalThis.crypto?.randomUUID?.()),
        });
      const asked = saveGuard?.(id, input);
      return asked ? asked.then(send) : send();
    },
    onSuccess: (result) => {
      attempt.current = null;
      insertPostedDocument(queryClient, result);
      return refreshAfter(queryClient, id);
    },
  });
}

type SaveGuard = (id: string, input: unknown) => Promise<void> | undefined;
let saveGuard: SaveGuard | null = null;

/** A check every save passes first: it may ask the user and reject (see `years.tsx`). */
export function setSaveGuard(guard: SaveGuard | null): void {
  saveGuard = guard;
}

/** Translate an error from a capability (or anything thrown) into a sentence. */
export function useErrorText(): (error: unknown) => string {
  return useErrorTextFor("core.error.generic");
}

/** Field errors from a validation envelope, keyed by issue path. */
export function useFieldErrors(error: unknown): Record<string, string> {
  const t = useT();
  if (!(error instanceof CapabilityError)) return {};
  const out: Record<string, string> = {};
  for (const issue of error.envelope.issues) {
    // the same resolver chain as the toast text, so a field and a toast never disagree (FAM-9)
    const hit = resolveErrorKey({ code: issue.code, params: issue.params }, isMessageKey);
    out[issue.path] = hit ? t(hit.key, hit.params) : t("core.error.generic");
  }
  return out;
}

/** Today's calendar date on this device as an ISO string. */
/** Seconds the device clock is ahead (+) or behind (-) the server, from an HTTP `Date` header; null when unreadable. */
export function clockDriftSeconds(serverDate: string | null, deviceNowMs: number = Date.now()): number | null {
  if (!serverDate) return null;
  const ms = Date.parse(serverDate);
  return Number.isNaN(ms) ? null : Math.round((deviceNowMs - ms) / 1000);
}

/** Default date for a NEW document: the session working date when one is set, else today (exam row 6). */
export function workingDate(): IsoDate {
  return isoDate(getWorkingDate() ?? todayIso());
}
export function todayIso(): IsoDate {
  return isoDate(localToday());
}

export function addDaysIso(iso: string, days: number): IsoDate {
  return isoDate(addDaysCalendar(iso, days));
}

/** Money helpers bound to the live locale. */
export function useMoney() {
  const fmt = useFormat();
  return {
    amount: (m: Money) => fmt.amount(m),
    full: (m: Money) => fmt.money(m),
    /** Sort key: minor units as a bigint. */
    key: (m: Money) => BigInt(m.minor),
    /** Chart value: major units as a float, only for drawing bars, never for arithmetic. */
    plot: (m: Money) => Number(m.minor),
  };
}

export const docStatusTone: Record<DocStatus, Tone> = { draft: "draft", posted: "posted", void: "loss" };
export const payStatusTone: Record<PayStatus, Tone> = { unpaid: "warning", partial: "info", paid: "profit" };

/** Screen that opens a document, when one exists for its type. */
export function docPath(doc: { type: DocType; id: string }): string | null {
  if (doc.type === "sale") return `/sales/${doc.id}`;
  if (doc.type === "purchase") return `/purchases/${doc.id}`;
  return null;
}

export function docTypeKey(type: DocType): MessageKey {
  return `core.doc_type.${type}` as MessageKey;
}

/** Dynamic message key (server codes, enum values); falls back to the raw code. */
export function useDynamicT(): (key: string, params?: Record<string, string | number>) => string {
  const t = useT();
  return (key, params) => (isMessageKey(key) ? t(key, params) : (key.split(".").pop() ?? key));
}

/** Sign of a money amount for colouring. */
export function moneyTone(m: Money, positive: Tone = "debit", negative: Tone = "credit"): Tone {
  const v = BigInt(m.minor);
  return v > 0n ? positive : v < 0n ? negative : "neutral";
}

/** ISO timestamp as "date hh:mm" in the live calendar and digits. */
export function useStamp(): (at: string) => string {
  const fmt = useFormat();
  return (at) => {
    const d = new Date(at);
    if (Number.isNaN(d.getTime())) return at;
    const pad = (n: number) => String(n).padStart(2, "0");
    const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    return `${fmt.date(day)} ${fmt.digits(`${pad(d.getHours())}:${pad(d.getMinutes())}`)}`;
  };
}

/** Money of the company currency from a minor-unit string (server params). */
export function iqdOf(minor: string): Money {
  return { unit: baseUnit(), minor: minor as Money["minor"] };
}

export type { Period };

/**
 * First day of the period that holds `iso`. Persian uses Solar Hijri months and
 * years; the week starts on Saturday (Monday in English).
 */
export function periodStart(iso: string, period: Period, locale: string, persian = locale === "fa"): string {
  return kitPeriodStart(iso, period, {
    persian,
    weekStartsOn: locale === "en" || locale === "tr" || locale === "fr" ? 1 : 6,
  });
}

/**
 * End of a report's default period (D21): the working date, or the date of the latest posted
 * document when that is later, so a document dated after today never hides from a default report.
 */
export function reportDefaultTo(working: string, latestPosted?: string | null): string {
  return latestPosted && /^\d{4}-\d{2}-\d{2}$/.test(latestPosted) && latestPosted > working ? latestPosted : working;
}

/**
 * Last day of a report month row that starts on `start`: the day before the next row's start, or
 * `fallback` for the last row. Works for Gregorian and Jalali buckets alike.
 */
export function bucketEnd(start: string, nextStart: string | undefined, fallback: string): string {
  if (!nextStart || nextStart <= start) return fallback;
  return addDaysCalendar(nextStart, -1);
}

/** Tahesab date alert: a document date that is not today, or far from today (over 31 days). */
export function dateAlert(iso: string, today: string = todayIso()): "far" | "not_today" | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || iso === today) return null;
  const days = Math.abs(Date.parse(`${iso}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000;
  return days > 31 ? "far" : "not_today";
}
