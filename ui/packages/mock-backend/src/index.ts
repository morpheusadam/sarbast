/**
 * Dev-only backend. Lives only in the `mock` build (composition.ts imports it
 * behind `import.meta.env.MODE === "mock"`); scripts/check-bundle.mjs fails the
 * build if MOCK_BACKEND_MARKER shows up in a web or tauri bundle.
 */
import {
  type CallOptions,
  type CoreCapabilities,
  errorEnvelope,
  type ErrorEnvelope,
  intStr,
  isoDate,
  type Result,
  type Transport,
} from "@sarbast/client-core";
import type { GoldCapabilities } from "@sarbast/client-gold/contract";

export const MOCK_BACKEND_MARKER = "sarbast-mock-backend-v0";

type Handler = (input: unknown) => unknown;

function todayIso(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export interface MockOptions {
  /** Simulated round trip in ms (default 150). */
  latencyMs?: number;
  /** Force a capability to fail with this envelope (error-state testing). */
  failures?: Readonly<Record<string, ErrorEnvelope>>;
  /** Clock for fixtures; tests pass a fixed date. */
  now?: () => Date;
}

export class MockTransport implements Transport {
  readonly kind = "mock";
  readonly #latency: number;
  readonly #failures: Readonly<Record<string, ErrorEnvelope>>;
  readonly #handlers: Readonly<Record<string, Handler>>;

  constructor(options: MockOptions = {}) {
    this.#latency = options.latencyMs ?? 150;
    this.#failures = options.failures ?? {};
    const now = options.now ?? (() => new Date());
    const hello = (): CoreCapabilities["core.system.hello"]["output"] => ({
      company_name: "طلا و جواهر نمونه",
      business_date: isoDate(todayIso(now())),
      open_documents: intStr("12"),
      sample_amount: { unit: "IRR", minor: intStr("1250000000") },
      server_version: MOCK_BACKEND_MARKER,
    });
    const rate = (): GoldCapabilities["gold.rate.today"]["output"] => ({
      per_gram_750: { unit: "IRR", minor: intStr("98500000") },
      as_of_ms: intStr(String(now().getTime())),
    });
    this.#handlers = { "core.system.hello": hello, "gold.rate.today": rate };
  }

  async call(id: string, input: unknown, options: CallOptions = {}): Promise<Result<unknown>> {
    if (this.#latency > 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, this.#latency);
        options.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(options.signal?.reason ?? new DOMException("Aborted", "AbortError"));
        });
      });
    }
    const failure = this.#failures[id];
    if (failure) return { ok: false, error: failure };
    const handler = this.#handlers[id];
    if (!handler) {
      return { ok: false, error: errorEnvelope("cap.unknown", "not_found", { params: { id } }) };
    }
    return { ok: true, value: handler(input) };
  }
}
