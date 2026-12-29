/**
 * The adapter registry: how a UI capability id (`core.invoice.post`, ...) is served by the Sotun
 * backend. Each area package fills one `AdapterMap` (see ./adapters/); `api` is what it calls.
 */
import { type ErrorEnvelope, errorEnvelope } from "@sarbast/client-core";
import type { RequestOptions, SotunHttp } from "./http";
import { SotunError } from "./errors";
import { reportRoute } from "./report-routes";

export interface Workspace {
  id: string;
  slug: string;
  name: string;
}

/** A stored record: user fields plus `id` and `version`. */
export type SotunRecord = { id: string; version: number } & Record<string, unknown>;

export interface ListOptions {
  filter?: Record<string, unknown>;
  sort?: string;
  limit?: number;
  cursor?: string;
  includeArchived?: boolean;
  fields?: string[];
}

export interface ListResult {
  items: SotunRecord[];
  cursor?: string;
}

export interface Crud {
  list(options?: ListOptions): Promise<ListResult>;
  get(id: string): Promise<SotunRecord>;
  create(fields: Record<string, unknown>): Promise<SotunRecord>;
  update(id: string, version: number, fields: Record<string, unknown>): Promise<SotunRecord>;
  delete(id: string, version: number): Promise<void>;
}

/** What an adapter may use. All methods throw `SotunError` on failure. */
export interface Api {
  /** Run a backend capability: `sb_<area>.<name>` in the selected workspace (global ones without). */
  cap<T = unknown>(
    id: string,
    input?: unknown,
    options?: { idempotencyKey?: string; signal?: AbortSignal; workspace?: string },
  ): Promise<T>;
  /** CRUD of one model of one app. */
  crud(app: string, model: string): Crud;
  /** A plain REST route of the backend (path below /api) that is not a capability. */
  rest<T = unknown>(
    path: string,
    body: unknown,
    method?: "GET" | "POST" | "PATCH" | "DELETE",
    options?: Pick<RequestOptions, "headers" | "credentials">,
  ): Promise<T>;
  /** Make another workspace the selected one (the screen reloads afterwards). */
  select(workspace: Workspace | null): void;
  /** The selected workspace, or null. */
  workspace(): Workspace | null;
}

export type Adapter<I = never, O = unknown> = (input: I, api: Api) => Promise<O>;
/** Capability id -> adapter. The input is unchecked at this boundary (the UI contract owns it). */
export type AdapterMap = Record<string, Adapter<never, unknown>>;

function fail(error: ErrorEnvelope): never {
  throw new SotunError(error);
}

export function createApi(
  http: SotunHttp,
  getWorkspace: () => Workspace | null,
  select: (workspace: Workspace | null) => void = () => undefined,
): Api {
  const need = (): Workspace => {
    const w = getWorkspace();
    if (!w)
      return fail(
        errorEnvelope("auth_required", "permission", { retryable: false, params: { reason: "no_workspace" } }),
      );
    return w;
  };
  const unwrap = <T>(r: Awaited<ReturnType<SotunHttp["request"]>>): T => {
    if (!r.ok) return fail(r.error);
    return r.value as T;
  };

  return {
    workspace: getWorkspace,

    async rest<T>(path: string, body: unknown, method = "POST", options = {}) {
      return unwrap<T>(await http.request(method, path, method === "GET" ? options : { ...options, body }));
    },

    select,

    async cap<T>(
      id: string,
      input?: unknown,
      options: { idempotencyKey?: string; signal?: AbortSignal; workspace?: string } = {},
    ) {
      const slug = options.workspace ?? getWorkspace()?.slug;
      const path = slug
        ? `/v1/t/${encodeURIComponent(slug)}/cap/${encodeURIComponent(id)}`
        : `/v1/cap/${encodeURIComponent(id)}`;
      const headers: Record<string, string> = {};
      if (options.idempotencyKey) headers["idempotency-key"] = options.idempotencyKey;
      const r = await http.request("POST", path, { body: input ?? {}, headers, signal: options.signal });
      return unwrap<T>(r);
    },

    crud(app, model) {
      const base = () =>
        `/v1/t/${encodeURIComponent(need().slug)}/${encodeURIComponent(app)}/${encodeURIComponent(model)}`;
      const etag = (version: number) => ({ "if-match": `"${version}"` });
      return {
        async list(o = {}) {
          const query: Record<string, string | undefined> = {
            filter: o.filter ? JSON.stringify(o.filter) : undefined,
            sort: o.sort,
            limit: o.limit === undefined ? undefined : String(o.limit),
            cursor: o.cursor,
            include_archived: o.includeArchived ? "true" : undefined,
            fields: o.fields?.join(","),
          };
          const out = unwrap<{ items?: SotunRecord[]; cursor?: string; next_cursor?: string }>(
            await http.request("GET", base(), { query }),
          );
          const cursor = out.cursor ?? out.next_cursor;
          return { items: out.items ?? [], ...(cursor ? { cursor } : {}) };
        },
        async get(id) {
          return unwrap<SotunRecord>(await http.request("GET", `${base()}/${encodeURIComponent(id)}`));
        },
        async create(fields) {
          return unwrap<SotunRecord>(await http.request("POST", base(), { body: fields }));
        },
        async update(id, version, fields) {
          return unwrap<SotunRecord>(
            await http.request("PATCH", `${base()}/${encodeURIComponent(id)}`, {
              body: fields,
              headers: etag(version),
            }),
          );
        },
        async delete(id, version) {
          unwrap(await http.request("DELETE", `${base()}/${encodeURIComponent(id)}`, { headers: etag(version) }));
        },
      };
    },
  };
}

/** Fallbacks the shell needs before any area package exists. Area adapters override them. */
/** Today's calendar day on this device (never the UTC day; client-sotun cannot import ui-kit, so this mirrors its `localToday`). */
export function localToday(): string {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

export const builtinAdapters: AdapterMap = {
  "core.system.hello": async (_input: never, api: Api) => {
    const ping = await api.cap<{ version?: string }>("sotun.system.ping", {}).catch(() => ({ version: "unknown" }));
    return {
      company_name: api.workspace()?.name ?? "",
      business_date: localToday(),
      open_documents: "0",
      sample_amount: { unit: "IQD", minor: "0" },
      server_version: ping.version ?? "unknown",
    };
  },

  "core.report.run": async (input: { id?: string; from?: string; to?: string } & Record<string, unknown>, api: Api) => {
    const route = reportRoute(String(input?.id ?? ""));
    if (!route)
      return fail(
        errorEnvelope("report.unknown", "not_found", { retryable: false, params: { id: String(input?.id ?? "") } }),
      );
    // only the ledger reports group by month, so only they take the calendar
    const { calendar, ...rest } = input;
    return api.cap(route.capability, route.area === "ledger" && calendar ? { ...rest, calendar } : rest);
  },
};
