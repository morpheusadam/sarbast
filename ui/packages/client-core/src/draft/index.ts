/**
 * DRAFT-CONTRACT (core). Hand-written stand-ins for the types that M1 will
 * generate from the server schema. Field names follow the wire format
 * (snake_case); money and quantities travel as decimal strings, never floats.
 */

declare const brand: unique symbol;
type Brand<T, B extends string> = T & { readonly [brand]: B };

/** Arbitrary-size integer as a base-10 string, e.g. "1250000". */
export type IntStr = Brand<string, "IntStr">;
/** Decimal as a string with a fixed scale, e.g. "12.500". */
export type DecStr = Brand<string, "DecStr">;
/** ISO calendar date, YYYY-MM-DD, in the business time zone. */
export type IsoDate = Brand<string, "IsoDate">;

export function intStr(value: string | bigint): IntStr {
  const s = String(value);
  if (!/^-?\d+$/.test(s)) throw new TypeError(`Not an integer string: ${s}`);
  return s as IntStr;
}

export function decStr(value: string): DecStr {
  if (!/^-?\d+(\.\d+)?$/.test(value)) throw new TypeError(`Not a decimal string: ${value}`);
  return value as DecStr;
}

export function isoDate(value: string): IsoDate {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new TypeError(`Not an ISO date: ${value}`);
  return value as IsoDate;
}

/** An amount of money in minor units of a currency (IRR has no minor unit). */
export interface Money {
  unit: string;
  minor: IntStr;
}

export type ErrorKind = "validation" | "not_found" | "conflict" | "permission" | "unavailable" | "internal";

export interface FieldIssue {
  path: string;
  code: string;
  params: Record<string, string>;
}

/** The one error shape every capability returns (Frontend-Plan §8). */
export interface ErrorEnvelope {
  code: string;
  kind: ErrorKind;
  params: Record<string, string>;
  issues: FieldIssue[];
  retryable: boolean;
  correlation_id: string;
}

export type Result<T, E = ErrorEnvelope> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export interface CallOptions {
  signal?: AbortSignal;
  /** Sent with every mutating call so a retry cannot post twice. */
  idempotencyKey?: string;
}

/**
 * How screens reach the backend. Screens never see which implementation runs:
 * MockTransport (dev), HttpTransport (web) or TauriTransport (desktop/mobile).
 */
export interface Transport {
  readonly kind: "mock" | "http" | "tauri";
  call(id: string, input: unknown, options?: CallOptions): Promise<Result<unknown>>;
}

export interface CapabilitySpec<I, O> {
  input: I;
  output: O;
}

export type CapabilityMap = Record<string, CapabilitySpec<unknown, unknown>>;

export interface SystemHello {
  company_name: string;
  business_date: IsoDate;
  open_documents: IntStr;
  sample_amount: Money;
  server_version: string;
}

/** Core capabilities known to M0. */
export interface CoreCapabilities extends CapabilityMap {
  "core.system.hello": CapabilitySpec<Record<string, never>, SystemHello>;
}
