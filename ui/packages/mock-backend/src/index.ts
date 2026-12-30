/**
 * Dev-only backend. Lives only in the `mock` build (composition.ts imports it
 * behind `import.meta.env.MODE === "mock"`); scripts/check-bundle.mjs fails the
 * build if MOCK_BACKEND_MARKER shows up in a web or tauri bundle.
 */
import { type CallOptions, errorEnvelope, type ErrorEnvelope, type Result, type Transport } from "@sarbast/client-core";
import { accessHandlers } from "./access-mock";
import { coreHandlers, fail, MOCK_BACKEND_MARKER, mockConvert, MockFailure } from "./core-handlers";
import { dashboardHandler } from "./dash-mock";
import { shopHandlers } from "./shop-mock";
import { seedShop } from "./shop-seed";
import { ledgerShopHandlers } from "./ledger-shop-mock";
import { moneyHandlers } from "./money-mock";
import { smsHandlers } from "./sms-mock";
import { peopleHandlers } from "./people-mock";
import { goldHandlers } from "./gold-handlers";
import { addBackStore } from "./stock-mock";
import { shopBooksHandlers } from "./shop-books-mock";
import { createStore } from "./store";

export { MOCK_BACKEND_MARKER };

type Handler = (input: unknown) => unknown;

export interface MockOptions {
  /** Simulated round trip in ms (default 150). */
  latencyMs?: number;
  /** Force a capability to fail with this envelope (error-state testing). */
  failures?: Readonly<Record<string, ErrorEnvelope>>;
  /** Clock for fixtures; tests pass a fixed date. */
  now?: () => Date;
  /** Start as a brand-new shop for the first-day checklist: no backup taken yet. */
  fresh?: boolean;
  /** The company's fixed edition; the demo shop is a gold shop. Tests of another edition's layout pick theirs here. */
  /** The demo company's edition; "unset" = a company from before editions existed (tests of every screen). */
  edition?: "general" | "inventory" | "gold" | "unset";
  /** With edition "inventory": fill it with the household goods shop instead of the shared gold-shop rows. */
  demo?: "shop";
}

export class MockTransport implements Transport {
  readonly kind = "mock";
  readonly #latency: number;
  readonly #failures: Readonly<Record<string, ErrorEnvelope>>;
  readonly #handlers: Readonly<Record<string, Handler>>;

  constructor(options: MockOptions = {}) {
    this.#latency = options.latencyMs ?? 150;
    this.#failures = options.failures ?? {};
    const store = createStore(options.now ?? (() => new Date()));
    if (options.fresh) store.settings.backup = { ...store.settings.backup, last_backup: "" };
    if (options.edition === "unset") {
      delete store.editionProfile;
      delete store.goldEnabled;
    } else if (options.edition) {
      store.editionProfile = options.edition;
      store.goldEnabled = options.edition === "gold";
      if (options.edition === "inventory") addBackStore(store);
    }
    const core = coreHandlers(store);
    const merged = {
      ...core,
      ...goldHandlers(store),
      ...moneyHandlers(store, core, fail),
      ...smsHandlers(store, core, fail),
      ...accessHandlers(store, options.edition === "inventory" ? "password" : "pin", fail),
      "core.dashboard.shop": dashboardHandler(store, core),
      ...(options.edition === "inventory" ? shopHandlers(store, core, mockConvert, fail) : {}),
      ...ledgerShopHandlers(store, core, mockConvert, fail, options.edition === "inventory"),
    };
    const people = options.edition === "inventory" ? peopleHandlers(store, merged) : {};
    this.#handlers = {
      ...merged,
      ...people,
      ...shopBooksHandlers(store, people),
    } as unknown as Record<string, Handler>;
    if (options.edition === "inventory" && options.demo === "shop") seedShop(store, this.#handlers, options.fresh);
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
    try {
      // Return a deep copy so screens never mutate the store by accident.
      return { ok: true, value: structuredClone(handler(input ?? {})) };
    } catch (error) {
      if (error instanceof MockFailure) return { ok: false, error: error.envelope };
      throw error;
    }
  }
}
