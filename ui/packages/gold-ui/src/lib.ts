import {
  CapabilityError,
  capCall,
  capQuery,
  decCmp,
  decDiv,
  type DecStr,
  type PartyKind,
  decIsZero,
  decMul,
  decStr,
  decToMinorExact,
  type IntStr,
  intStr,
  type Money,
  parseUserDecimal,
  useCoreClient,
} from "@sarbast/client-core";
import { type GoldCapabilities, type Karat, type Metal, type Voucher, useGoldClient } from "@sarbast/client-gold";
import {
  baseUnit,
  currencyScale,
  isMessageKey,
  type MessageKey,
  resolveErrorKey,
  type Translate,
  useFormat,
  useT,
} from "@sarbast/i18n";
import { getWorkingDate, localToday as kitLocalToday, parseAyar, useWeightDecimals } from "@sarbast/ui-kit";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type GoldId = keyof GoldCapabilities & string;

/** Whole number of coins from the field text (grouping marks allowed); 0 when it is not 1..999999. */
export function coinCount(text: string): number {
  const t = text.replace(/[,\s]/g, "");
  return /^\d{1,6}$/.test(t) ? Number(t) : 0;
}

/** Assay (parts per thousand of pure gold) of a karat: 18 -> 750, 21 -> 875, 24 -> 1000. */
export const assayOf = (k: number) => Math.round((k * 1000) / 24);
/**
 * The same assay to one decimal in integer maths, the way the server stores a karat (basis points,
 * half up): 18 -> "750", 21 -> "875", 22 -> "916.7" (not the rounded 917), 24 -> "1000".
 */
export function assayExact(k: number): string {
  const bp = Math.floor((k * 20000 + 24) / 48);
  return bp % 10 === 0 ? String(bp / 10) : `${Math.floor(bp / 10)}.${bp % 10}`;
}
/**
 * Spreadsheet-style ayar typing for a purity field (per mille): "18", "18k", "عیار ۱۸" give 750,
 * "750" / "۷۵۰" stay 750. null when the text is not an ayar (the normal number reading applies).
 */
export function ayarToPurity(text: string): string | null {
  const a = parseAyar(text);
  if (a === null) return null;
  const n = Number(a);
  if (n === 0) return null;
  return n <= 24 ? assayExact(n) : String(Math.min(n, 1000));
}
/** The weight of `karat` gold that equals `weight` grams assayed at `assayText` (parts per thousand):
 * weight x assay / assay of the karat (exam rows 21, 55). null when the assay is empty or not 1..1000. */
export function assayWeight(weight: string, assayText: string, karat: Karat): DecStr | null {
  const text = assayText.trim();
  if (!/^\d{1,4}(\.\d{1,3})?$/.test(text)) return null;
  if (Number(text) <= 0 || Number(text) > 1000) return null;
  return decDiv(decMul(weight as DecStr, text as DecStr, 6), assayExact(karat) as DecStr, 3) as DecStr;
}
export const KARATS: readonly Karat[] = [24, 22, 21, 18];

export const METALS: readonly Metal[] = ["gold", "silver", "platinum"];

/** Fineness a new silver or platinum line starts with (per mille). */
export const DEFAULT_FINENESS: Record<Exclude<Metal, "gold">, string> = { silver: "925", platinum: "950" };

/** User-typed fineness (per mille, one decimal); null when not a number. */
export function toFineness(text: string): DecStr | null {
  const parsed = parseUserDecimal(text);
  return parsed === null ? null : decStr(decMul(parsed, "1", 1));
}

/** Read a gold capability through TanStack Query (key = ["cap", id, input]). */
export function useGoldQuery<K extends GoldId>(id: K, input: GoldCapabilities[K]["input"], enabled = true) {
  return useQuery({ ...capQuery(useGoldClient(), id, input), enabled });
}

/** Mutating gold call; success invalidates every cached read. */
export function useGoldMutation<K extends GoldId>(id: K) {
  const client = useGoldClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: GoldCapabilities[K]["input"]) =>
      capCall(client, id, input, { idempotencyKey: globalThis.crypto?.randomUUID?.() }),
    onSuccess: (data) => {
      // RD-6: a posted voucher comes back whole, so the unfiltered list shows it at once, before the refetch
      if (id === "gold.voucher.save" || id === "gold.voucher.post_draft") insertVoucher(queryClient, data);
      return queryClient.invalidateQueries({ queryKey: ["cap"] });
    },
  });
}

/** Put a just-saved voucher at the top of every cached unfiltered `gold.voucher.list`. */
export function insertVoucher(queryClient: QueryClient, saved: unknown): void {
  const doc = (saved as { voucher?: Voucher } | undefined)?.voucher;
  if (!doc?.id) return;
  queryClient.setQueriesData<Voucher[]>({ queryKey: ["cap", "gold.voucher.list", "{}"] }, (old) =>
    old ? [doc, ...old.filter((v) => v.id !== doc.id)] : old,
  );
}

/** Contacts tagged as labs (exam row 91: a lab is a party with the `lab` tag). */
export function useLabOptions() {
  const parties = useQuery(capQuery(useCoreClient(), "core.party.list", { kind: "all", role: "lab" }));
  return (parties.data ?? []).map((p) => ({ value: p.id, label: p.name }));
}

/** Names of one master list, for input suggestions. */
export function useListNames(kind: "made_name" | "colour" | "ring_size" | "showcase"): string[] {
  const items = useQuery(capQuery(useCoreClient(), "core.list.list", {})).data ?? [];
  return items.filter((x) => x.kind === kind).map((x) => x.name);
}

/** Contacts for pickers (customer at the counter, fixing party). */
export function usePartyOptions() {
  const parties = useQuery(capQuery(useCoreClient(), "core.party.list", { kind: "all" }));
  return (parties.data ?? []).map((p) => ({
    value: p.id,
    label: p.name,
    balance: p.balance,
    metal: p.profile?.default_metal as Metal | undefined,
  }));
}

/** Suppliers (wholesalers) for the wholesale picker; a refused load leaves the list empty. */
export function useSupplierOptions() {
  const parties = useQuery(capQuery(useCoreClient(), "core.party.list", { kind: "supplier" }));
  return (parties.data ?? []).map((p) => ({ id: p.id, name: p.name }));
}

/** Create a party of any kind on the spot (name, kind, optional phone); success refreshes every read. */
export function useCreateParty() {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; kind: PartyKind; phone: string }) =>
      capCall(
        client,
        "core.party.create",
        {
          name: input.name,
          kind: input.kind,
          phone: input.phone,
          city: "",
          credit_limit_minor: null,
          tax_id: "",
          address: "",
          notes: "",
        },
        { idempotencyKey: globalThis.crypto?.randomUUID?.() },
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cap"] }),
  });
}
/** Create a supplier party on the spot (name plus optional phone); success refreshes every read. */
export function useCreateSupplier() {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; phone: string }) =>
      capCall(
        client,
        "core.party.create",
        {
          name: input.name,
          kind: "supplier",
          phone: input.phone,
          city: "",
          credit_limit_minor: null,
          tax_id: "",
          address: "",
          notes: "",
        },
        { idempotencyKey: globalThis.crypto?.randomUUID?.() },
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cap"] }),
  });
}

/** Translate a capability error into a sentence (gold codes first, then generic). */
/** Short warning tone for a refused scan or entry (silent where audio is unavailable). */
export function beep(): void {
  try {
    const Ctx = globalThis.AudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    osc.frequency.value = 880;
    osc.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
    osc.onended = () => void ctx.close();
  } catch {
    /* no audio device */
  }
}

export function useGoldErrorText(): (error: unknown) => string {
  const t = useT();
  return (error) => {
    if (error instanceof CapabilityError) {
      const hit = resolveErrorKey(error.envelope, isMessageKey);
      if (hit) {
        if (hit.key === "gold.error.tag.duplicate") beep();
        return t(hit.key, hit.params);
      }
    }
    return t("gold.error.generic");
  };
}

/** The karat the books count gold in (gold setting `ref_karat`, 21 until it loads or when unset); exam row 42. */
export function useRefKarat(): Karat {
  const k = useGoldQuery("gold.settings.get", {}).data?.ref_karat;
  return (KARATS as readonly number[]).includes(k ?? 0) ? (k as Karat) : 21;
}
/** `useT` whose messages can print the reference karat as `{karat}` (exam row 42). */
export function useGoldT(): Translate {
  const t = useT();
  const fmt = useFormat();
  const karat = fmt.number(String(useRefKarat()));
  return (key, params) => t(key, { karat, ...params });
}

/** The `{karat}` value of report descriptions on the hub (the reference karat, in the live digits). */
export function useGoldDescriptionParams(): Record<string, string> {
  const fmt = useFormat();
  return { karat: fmt.number(String(useRefKarat())) };
}

/** Gram and money display bound to the live locale. */
export function useGoldFormat() {
  const t = useT();
  const fmt = useFormat();
  const places = useWeightDecimals();
  const refKarat = useRefKarat();
  return {
    grams: (weight: string) =>
      t("gold.unit.grams", { value: fmt.number(places >= 3 ? weight : decMul(weight as DecStr, "1", places)) }),
    /** Weight in the reference karat the books use, with its assay printed (exam rows 92, 117, 42). */
    grams750: (weight: string) =>
      // an empty or zero weight shows a dash, never a «0 g · 875» placeholder (F63)
      !weight || decCmp(weight as DecStr, "0") === 0
        ? "—"
        : t("gold.unit.grams_basis", {
            value: fmt.number(places >= 3 ? weight : decMul(weight as DecStr, "1", places)),
            assay: fmt.number(String(assayOf(refKarat))),
          }),
    /** Weight of pure (1000) gold, with the basis printed (exam rows 92, 117). */
    gramsPure: (weight: string) =>
      t("gold.unit.grams_pure", { value: fmt.number(places >= 3 ? weight : decMul(weight as DecStr, "1", places)) }),
    karat: (k: Karat) => t("gold.unit.karat", { value: fmt.number(String(k)) }),
    /** The karat with its assay, "18 (750)" (exam row 10). */
    karatAssay: (k: Karat) =>
      t("gold.unit.karat_assay", { value: fmt.number(String(k)), assay: fmt.number(String(assayOf(k))) }),
    money: (m: Money) => fmt.money(m),
    amount: (m: Money) => fmt.amount(m),
    minor: (minor: string) => fmt.money(iqdOf(minor)),
    pct: (v: string) => t("gold.unit.pct", { value: fmt.number(v) }),
  };
}

export function iqdOf(minor: string): Money {
  return { unit: baseUnit(), minor: minor as Money["minor"] };
}

/** User-typed amount to minor units (string arithmetic only); null when not a number. */
export function toMinor(text: string, unit = baseUnit()): IntStr | null {
  const parsed = parseUserDecimal(text);
  if (parsed === null) return null;
  const minor = decToMinorExact(parsed, currencyScale(unit));
  return minor === null ? null : intStr(minor);
}

/** The rate of `code` in force on `date`: the latest row dated on or before it, else the undated row. */
export function rateOn(
  rows: readonly { code: string; rate: string; date?: string | undefined }[],
  code: string,
  date: string,
): string | null {
  let dated: [string, string] | null = null;
  let undated: string | null = null;
  for (const r of rows) {
    if (r.code !== code) continue;
    const d = r.date ?? "";
    if (d === "") undated = r.rate;
    else if (d <= date && (dated === null || d > dated[0])) dated = [d, r.rate];
  }
  const rate = parseUserDecimal(dated ? dated[1] : (undated ?? ""));
  return rate !== null && decCmp(rate, "0") > 0 ? rate : null;
}

/** The day a table rate of `code` was set for, as of `date` ("" for an undated row; null when none). */
export function rateDateOn(
  rows: readonly { code: string; rate: string; date?: string | undefined }[],
  code: string,
  date: string,
): string | null {
  let dated: string | null = null;
  let undated = false;
  for (const r of rows) {
    if (r.code !== code) continue;
    const d = r.date ?? "";
    if (d === "") undated = true;
    else if (d <= date && (dated === null || d > dated)) dated = d;
  }
  return dated ?? (undated ? "" : null);
}

/** An amount typed in the foreign `unit`, in base minor units at the rate of `date`; null without a rate. */
export function fxToBase(
  text: string,
  unit: string,
  rows: readonly { code: string; rate: string; date?: string | undefined }[],
  date: string,
): IntStr | null {
  const parsed = parseUserDecimal(text);
  const rate = rateOn(rows, unit, date);
  if (parsed === null || rate === null) return null;
  // more decimals than the currency has is refused, never rounded (A8-4)
  if (decToMinorExact(parsed, currencyScale(unit)) === null) return null;
  const major = decMul(parsed, "1", currencyScale(unit));
  const base = intStr(decMul(decMul(major, rate, 12), `1${"0".repeat(currencyScale(baseUnit()))}`, 0));
  return decCmp(base, "0") > 0 ? base : null;
}

/** User-typed grams (3 decimals); null when not a number. */
export function toGrams(text: string): DecStr | null {
  const parsed = parseUserDecimal(text);
  return parsed === null ? null : decStr(decMul(parsed, "1", 3));
}

/** Error key for a positive number field, or null. */
export function positiveError(value: string | null, text: string, allowZero = false): MessageKey | null {
  if (!text.trim()) return "gold.validation.required";
  if (value === null) return "gold.validation.number";
  if (value.startsWith("-") || (!allowZero && decIsZero(value))) return "gold.validation.positive";
  return null;
}

/** Error key for a fineness field (1 to 1000 per mille), or null. */
export function finenessError(value: DecStr | null, text: string): MessageKey | null {
  const error = positiveError(value, text);
  if (error || value === null) return error;
  return decCmp(value, "1") < 0 || decCmp(value, "1000") > 0 ? "gold.metal.fineness_range" : null;
}

/** Plot value for charts only (never used for arithmetic). */
export function plot(m: Money): number {
  return Number(m.minor);
}
/** Today as YYYY-MM-DD in local time, to flag a rate that is not from today (counter and dashboard). */
/** Default date for a NEW gold document: the session working date when one is set, else today (exam row 6). */
export function workingDay(): string {
  return getWorkingDate() ?? localToday();
}
export function localToday(): string {
  return kitLocalToday();
}
