/** Thin fetch wrapper for the Sotun HTTP API: cookies, CSRF header, error mapping. */
import { type ErrorEnvelope, errorEnvelope, type Result } from "@sarbast/client-core";
import { problemToEnvelope } from "./errors";

export interface RequestOptions {
  body?: unknown;
  headers?: Record<string, string>;
  query?: Record<string, string | undefined>;
  signal?: AbortSignal;
  /** `omit` sends and takes no cookie (checking a password without changing the session). */
  credentials?: RequestCredentials;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class SotunHttp {
  readonly base: string;
  readonly #fetch: FetchLike;

  constructor(base = "/api", fetchImpl?: FetchLike) {
    this.base = base.replace(/\/+$/, "");
    this.#fetch = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async request<T = unknown>(method: string, path: string, opts: RequestOptions = {}): Promise<Result<T>> {
    const headers: Record<string, string> = { accept: "application/json", ...opts.headers };
    const safe = method === "GET" || method === "HEAD";
    // Cookie-authenticated unsafe requests must carry this header (Sotun CSRF rule).
    if (!safe) headers["x-sotun"] = "1";
    let body: string | undefined;
    if (opts.body !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(opts.body);
    }
    let url = `${this.base}${path}`;
    if (opts.query) {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(opts.query)) if (v !== undefined) q.set(k, v);
      const s = q.toString();
      if (s) url += `?${s}`;
    }

    let response: Response;
    try {
      response = await this.#fetch(url, {
        method,
        headers,
        body,
        signal: opts.signal,
        credentials: opts.credentials ?? "include",
      });
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === "AbortError";
      return {
        ok: false,
        error: aborted
          ? errorEnvelope("transport.aborted", "unavailable", { retryable: false })
          : errorEnvelope("transport.offline", "unavailable"),
      };
    }
    const text = await response.text().catch(() => "");
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    if (response.ok) return { ok: true, value: parsed as T };
    const correlation = response.headers.get("x-request-id") ?? undefined;
    const error: ErrorEnvelope = problemToEnvelope(response.status, parsed, correlation);
    return { ok: false, error };
  }
}
