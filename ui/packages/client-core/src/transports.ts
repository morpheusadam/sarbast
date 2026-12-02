import type { CallOptions, ErrorEnvelope, ErrorKind, Result, Transport } from "./draft";

export function errorEnvelope(
  code: string,
  kind: ErrorKind,
  options: { retryable?: boolean; params?: Record<string, string> } = {},
): ErrorEnvelope {
  return {
    code,
    kind,
    params: options.params ?? {},
    issues: [],
    retryable: options.retryable ?? kind === "unavailable",
    correlation_id: globalThis.crypto?.randomUUID?.() ?? "local",
  };
}

function isEnvelope(value: unknown): value is ErrorEnvelope {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as ErrorEnvelope).code === "string" &&
    typeof (value as ErrorEnvelope).kind === "string"
  );
}

/** Web transport: POST /v1/cap/{id} with a JSON body. The server arrives in M1. */
export class HttpTransport implements Transport {
  readonly kind = "http";
  readonly #base: string;
  readonly #fetch: typeof fetch;

  constructor(baseUrl: string, fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)) {
    this.#base = baseUrl.replace(/\/+$/, "");
    this.#fetch = fetchImpl;
  }

  async call(id: string, input: unknown, options: CallOptions = {}): Promise<Result<unknown>> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (options.idempotencyKey) headers["idempotency-key"] = options.idempotencyKey;
    let response: Response;
    try {
      response = await this.#fetch(`${this.#base}/v1/cap/${encodeURIComponent(id)}`, {
        method: "POST",
        headers,
        body: JSON.stringify(input ?? {}),
        signal: options.signal,
        credentials: "include",
      });
    } catch {
      return { ok: false, error: errorEnvelope("transport.offline", "unavailable") };
    }
    const body: unknown = await response.json().catch(() => null);
    if (response.ok) return { ok: true, value: body };
    if (isEnvelope(body)) return { ok: false, error: body };
    return {
      ok: false,
      error: errorEnvelope("transport.http_status", response.status >= 500 ? "unavailable" : "internal", {
        params: { status: String(response.status) },
      }),
    };
  }
}

/**
 * Desktop/mobile transport stub. The Tauri shell is deferred (owner scope
 * decision, 2026-12-02); until then every call reports `unavailable`.
 */
export class TauriTransport implements Transport {
  readonly kind = "tauri";

  async call(): Promise<Result<unknown>> {
    return { ok: false, error: errorEnvelope("transport.tauri_unavailable", "unavailable", { retryable: false }) };
  }
}
