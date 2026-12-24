/**
 * Error mapping: Sotun problem+json -> the ErrorEnvelope of the client-core contract.
 *
 * A backend body that already carries one of the 16 Sarbast codes passes through unchanged. Any
 * other body gets a status-based default; the original backend code is kept in `params.backend_code`.
 */
import { type ErrorEnvelope, type ErrorKind, errorEnvelope, type FieldIssue } from "@sarbast/client-core";

/** The 16 error codes of the Sarbast contract and the envelope kind each one maps to. */
export const SARBAST_ERROR_KINDS = {
  entry_unbalanced: "validation",
  period_closed: "conflict",
  module_disabled: "unavailable",
  not_implemented: "unavailable",
  stale_version: "conflict",
  insufficient_stock: "conflict",
  document_posted: "conflict",
  duplicate_number: "conflict",
  auth_required: "permission",
  forbidden: "permission",
  validation: "validation",
  not_found: "not_found",
  over_allocation: "validation",
  bad_transition: "conflict",
  rate_missing: "validation",
  rate_stale: "conflict",
  account_not_postable: "validation",
} as const satisfies Record<string, ErrorKind>;

export type SarbastErrorCode = keyof typeof SARBAST_ERROR_KINDS;

export const SARBAST_ERROR_CODES = Object.keys(SARBAST_ERROR_KINDS) as SarbastErrorCode[];

export function isSarbastCode(code: unknown): code is SarbastErrorCode {
  return typeof code === "string" && Object.hasOwn(SARBAST_ERROR_KINDS, code);
}

/** Thrown inside adapters; `SotunTransport.call` turns it into a failed Result. */
export class SotunError extends Error {
  readonly envelope: ErrorEnvelope;
  constructor(envelope: ErrorEnvelope) {
    super(envelope.code);
    this.name = "SotunError";
    this.envelope = envelope;
  }
}

/** The envelope for a capability the backend (or an adapter) does not provide yet. */
export function notImplemented(id: string): ErrorEnvelope {
  return errorEnvelope("not_implemented", "unavailable", { retryable: false, params: { capability: id } });
}

const PARAM_PREFIX = "/params/";

interface ProblemItem {
  path?: unknown;
  code?: unknown;
  message?: unknown;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function statusDefault(status: number): { code: SarbastErrorCode | "internal" | "unavailable"; retryable?: boolean } {
  if (status === 401) return { code: "auth_required" };
  if (status === 403) return { code: "forbidden" };
  if (status === 404) return { code: "not_found" };
  if (status === 409 || status === 412 || status === 428) return { code: "stale_version" };
  if (status === 400 || status === 422) return { code: "validation" };
  if (status === 429) return { code: "unavailable", retryable: true };
  if (status >= 500) return { code: "internal", retryable: status === 502 || status === 503 || status === 504 };
  return { code: "internal" };
}

/**
 * Convert an HTTP error response (parsed JSON body or null) to an envelope.
 * `errors[]` entries at `/params/<key>` fill `params`; the others become field issues.
 */
export function problemToEnvelope(status: number, body: unknown, correlationId?: string): ErrorEnvelope {
  const b = asRecord(body);
  const backendCode = typeof b?.code === "string" ? b.code : undefined;
  const params: Record<string, string> = {};
  const issues: FieldIssue[] = [];

  const items = Array.isArray(b?.errors) ? (b.errors as ProblemItem[]) : [];
  for (const item of items) {
    const it = asRecord(item);
    if (!it || typeof it.path !== "string") continue;
    const message = typeof it.message === "string" ? it.message : "";
    if (it.path.startsWith(PARAM_PREFIX)) {
      params[it.path.slice(PARAM_PREFIX.length)] = message;
    } else {
      issues.push({
        path: it.path,
        code: typeof it.code === "string" ? it.code : "invalid",
        params: message ? { message } : {},
      });
    }
  }

  let code: string;
  let kind: ErrorKind;
  let retryable: boolean | undefined;
  if (isSarbastCode(backendCode)) {
    code = backendCode;
    kind = SARBAST_ERROR_KINDS[backendCode];
    retryable = backendCode === "module_disabled" || backendCode === "not_implemented" ? false : undefined;
  } else if (status === 404 && backendCode === "kernel.unknown_capability") {
    code = "not_implemented";
    kind = "unavailable";
    retryable = false;
  } else {
    const d = statusDefault(status);
    code = d.code;
    kind = d.code === "internal" ? "internal" : d.code === "unavailable" ? "unavailable" : SARBAST_ERROR_KINDS[d.code];
    retryable = d.retryable;
    if (backendCode) params.backend_code = backendCode;
  }
  params.status = String(status);
  if (typeof b?.detail === "string" && !params.detail) params.detail = b.detail;

  const env = errorEnvelope(code, kind, { retryable, params });
  env.issues = issues;
  if (correlationId) env.correlation_id = correlationId;
  return env;
}

/** Any thrown value -> envelope (used by `SotunTransport.call`). */
export function toEnvelope(e: unknown): ErrorEnvelope {
  if (e instanceof SotunError) return e.envelope;
  const message = e instanceof Error ? e.message : String(e);
  return errorEnvelope("internal", "internal", { retryable: false, params: { message } });
}
