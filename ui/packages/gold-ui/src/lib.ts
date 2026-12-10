import {
  CapabilityError,
  capCall,
  capQuery,
  type DecStr,
  decIsZero,
  decMul,
  decStr,
  type IntStr,
  intStr,
  type Money,
  parseUserDecimal,
  useCoreClient,
} from "@sarbast/client-core";
import { type GoldCapabilities, type Karat, useGoldClient } from "@sarbast/client-gold";
import { currencyScale, isMessageKey, type MessageKey, useFormat, useT } from "@sarbast/i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type GoldId = keyof GoldCapabilities & string;

export const KARATS: readonly Karat[] = [24, 22, 21, 18];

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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cap"] }),
  });
}

/** Contacts for pickers (customer at the counter, fixing party). */
export function usePartyOptions() {
  const parties = useQuery(capQuery(useCoreClient(), "core.party.list", { kind: "all" }));
  return (parties.data ?? []).map((p) => ({ value: p.id, label: p.name, balance: p.balance }));
}

/** Translate a capability error into a sentence (gold codes first, then generic). */
export function useGoldErrorText(): (error: unknown) => string {
  const t = useT();
  return (error) => {
    if (error instanceof CapabilityError) {
      const { code, issues } = error.envelope;
      for (const c of code === "validation" && issues[0] ? [issues[0].code, code] : [code]) {
        const key = `gold.error.${c.replace(/^gold\./, "").replace(/[^a-z0-9_.]/g, "_")}`;
        if (isMessageKey(key)) return t(key);
      }
    }
    return t("gold.error.generic");
  };
}

/** Gram and money display bound to the live locale. */
export function useGoldFormat() {
  const t = useT();
  const fmt = useFormat();
  return {
    grams: (weight: string) => t("gold.unit.grams", { value: fmt.number(weight) }),
    karat: (k: Karat) => t("gold.unit.karat", { value: fmt.number(String(k)) }),
    money: (m: Money) => fmt.money(m),
    amount: (m: Money) => fmt.amount(m),
    minor: (minor: string) => fmt.money(iqdOf(minor)),
    pct: (v: string) => t("gold.unit.pct", { value: fmt.number(v) }),
  };
}

export function iqdOf(minor: string): Money {
  return { unit: "IQD", minor: minor as Money["minor"] };
}

/** User-typed amount to minor units (string arithmetic only); null when not a number. */
export function toMinor(text: string, unit = "IQD"): IntStr | null {
  const parsed = parseUserDecimal(text);
  if (parsed === null) return null;
  return intStr(decMul(parsed, `1${"0".repeat(currencyScale(unit))}`, 0));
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

/** Plot value for charts only (never used for arithmetic). */
export function plot(m: Money): number {
  return Number(m.minor);
}
