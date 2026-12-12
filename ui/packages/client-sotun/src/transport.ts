/** The Transport the web app uses in `sotun` mode: UI capability ids -> Sotun HTTP calls. */
import type { CallOptions, Result, Transport } from "@sarbast/client-core";
import { adapters } from "./adapters";
import { notImplemented, toEnvelope } from "./errors";
import { type FetchLike, SotunHttp } from "./http";
import { type Api, type AdapterMap, builtinAdapters, createApi } from "./registry";
import { SessionClient } from "./session";

export interface SotunTransportOptions {
  /** API base, default `/api` (the vite proxy in dev, same origin in production). */
  base?: string;
  fetch?: FetchLike;
  /** Extra adapters, merged over the built-in and area ones (used by tests). */
  adapters?: AdapterMap;
}

export class SotunTransport implements Transport {
  /** Same wire kind as the plain HTTP transport; the contract has no separate value. */
  readonly kind = "http";
  readonly session: SessionClient;
  readonly api: Api;
  readonly #adapters: AdapterMap;

  constructor(options: SotunTransportOptions = {}) {
    const http = new SotunHttp(options.base ?? "/api", options.fetch);
    this.session = new SessionClient(http);
    this.api = createApi(
      http,
      () => this.session.workspace,
      (w) => this.session.select(w),
    );
    this.#adapters = { ...builtinAdapters, ...adapters, ...options.adapters };
  }

  async call(id: string, input: unknown, options: CallOptions = {}): Promise<Result<unknown>> {
    try {
      const adapter = Object.hasOwn(this.#adapters, id) ? this.#adapters[id] : undefined;
      if (adapter) {
        const value = await (adapter as (i: unknown, a: Api) => Promise<unknown>)(input, this.api);
        return { ok: true, value };
      }
      // Backend-native ids pass straight through.
      if (id.startsWith("sb_") || id.startsWith("sotun.")) {
        const value = await this.api.cap(id, input, {
          idempotencyKey: options.idempotencyKey,
          signal: options.signal,
        });
        return { ok: true, value };
      }
      return { ok: false, error: notImplemented(id) };
    } catch (e) {
      return { ok: false, error: toEnvelope(e) };
    }
  }
}
