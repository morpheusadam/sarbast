import {
  CapabilityError,
  capCall,
  capQuery,
  type CoreCapabilities,
  type DocStatus,
  type DocType,
  type IsoDate,
  isoDate,
  type Money,
  type PayStatus,
  useCoreClient,
} from "@sarbast/client-core";
import { isMessageKey, type MessageKey, useFormat, useT } from "@sarbast/i18n";
import type { Tone } from "@sarbast/ui-kit";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type CoreId = keyof CoreCapabilities & string;

/** Read a core capability through TanStack Query (key = ["cap", id, input]). */
export function useCoreQuery<K extends CoreId>(id: K, input: CoreCapabilities[K]["input"], enabled = true) {
  return useQuery({ ...capQuery(useCoreClient(), id, input), enabled });
}

/** Mutating call; every success invalidates cached reads so lists refresh. */
export function useCoreMutation<K extends CoreId>(id: K) {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CoreCapabilities[K]["input"]) =>
      capCall(client, id, input, { idempotencyKey: globalThis.crypto?.randomUUID?.() }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cap"] }),
  });
}

function codeKey(code: string): string {
  return `core.error.${code.replace(/[^a-z0-9_.]/g, "_")}`;
}

/** Translate an error from a capability (or anything thrown) into a sentence. */
export function useErrorText(): (error: unknown) => string {
  const t = useT();
  return (error) => {
    if (error instanceof CapabilityError) {
      const key = codeKey(error.envelope.code);
      if (isMessageKey(key)) return t(key, error.envelope.params);
      const gold = `gold.error.${error.envelope.code.replace(/^gold\./, "")}`;
      if (isMessageKey(gold)) return t(gold);
    }
    return t("core.error.generic");
  };
}

/** Field errors from a validation envelope, keyed by issue path. */
export function useFieldErrors(error: unknown): Record<string, string> {
  const t = useT();
  if (!(error instanceof CapabilityError)) return {};
  const out: Record<string, string> = {};
  for (const issue of error.envelope.issues) {
    const key = codeKey(issue.code);
    out[issue.path] = isMessageKey(key) ? t(key, issue.params) : t("core.error.generic");
  }
  return out;
}

/** Today's calendar date on this device as an ISO string. */
export function todayIso(): IsoDate {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return isoDate(`${d.getFullYear()}-${m}-${day}`);
}

export function addDaysIso(iso: string, days: number): IsoDate {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return isoDate(`${d.getFullYear()}-${m}-${day}`);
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
  return { unit: "IQD", minor: minor as Money["minor"] };
}

export type Period = "today" | "week" | "month" | "year";

/**
 * First day of the period that holds `iso`. Persian uses Solar Hijri months and
 * years; the week starts on Saturday (Monday in English).
 */
export function periodStart(iso: string, period: Period, locale: string): string {
  if (period === "today") return iso;
  const date = new Date(`${iso}T12:00:00Z`);
  if (period === "week") return addDaysIso(iso, -((date.getUTCDay() + (locale === "en" ? 6 : 1)) % 7));
  const calendar = locale === "fa" ? "en-US-u-ca-persian" : "en-US";
  const parts = new Intl.DateTimeFormat(calendar, { month: "numeric", day: "numeric", timeZone: "UTC" }).formatToParts(
    date,
  );
  const month = Number(parts.find((p) => p.type === "month")?.value);
  const day = Number(parts.find((p) => p.type === "day")?.value);
  if (period === "month") return addDaysIso(iso, 1 - day);
  if (locale !== "fa") return `${iso.slice(0, 4)}-01-01`;
  const dayOfYear = month <= 7 ? (month - 1) * 31 + day : 186 + (month - 7) * 30 + day;
  return addDaysIso(iso, 1 - dayOfYear);
}
