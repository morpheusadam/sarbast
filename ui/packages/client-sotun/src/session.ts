/** Sign-up, login, logout and workspace selection against the Sotun auth and tenancy API. */
import type { Result } from "@sarbast/client-core";
import type { SotunHttp } from "./http";
import type { Workspace } from "./registry";

export interface SotunUser {
  id: string;
  email: string;
  display_name: string;
  locale?: string;
  is_operator?: boolean;
}

export interface AuthResult {
  user: SotunUser;
  token?: string;
}

export interface WorkspaceEntry {
  workspace: Workspace;
  roles: string[];
}

interface TenantRow {
  tenant: { id: string; slug: string; name: string };
  roles: string[];
}

const STORAGE_KEY = "sarbast.sotun.workspace";

function remember(slug: string | null): void {
  try {
    if (slug) localStorage.setItem(STORAGE_KEY, slug);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage blocked: the choice is simply not remembered */
  }
}

function remembered(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export class SessionClient {
  readonly #http: SotunHttp;
  #workspace: Workspace | null = null;

  constructor(http: SotunHttp) {
    this.#http = http;
  }

  /** The selected workspace (the transport uses it for every capability call). */
  get workspace(): Workspace | null {
    return this.#workspace;
  }

  signup(email: string, password: string, displayName: string): Promise<Result<AuthResult>> {
    return this.#http.request<AuthResult>("POST", "/v1/auth/signup", {
      body: { email, password, display_name: displayName },
    });
  }

  /** `totp` is the second step; an account that has one answers `backend_code: auth.totp_required` without it. */
  login(email: string, password: string, totp?: string): Promise<Result<AuthResult>> {
    return this.#http.request<AuthResult>("POST", "/v1/auth/login", {
      body: { email, password, ...(totp ? { totp } : {}) },
    });
  }

  /** The address of Sarbast's site when accounts come from there, else null. */
  async site(): Promise<string | null> {
    const r = await this.#http.request<{ url?: string | null }>("GET", "/v1/site");
    return (r.ok && r.value.url) || null;
  }

  /** Whether the site knows this name and password (`backend_code: site.unreachable` when it is silent). */
  siteLogin(username: string, password: string): Promise<Result<{ username: string }>> {
    return this.#http.request("POST", "/v1/site/login", { body: { username, password } });
  }

  async logout(): Promise<Result<unknown>> {
    const r = await this.#http.request("POST", "/v1/auth/logout");
    this.#workspace = null;
    remember(null);
    return r;
  }

  /** Who is signed in; `ok:false` with `auth_required` when nobody is. */
  me(): Promise<Result<{ user: SotunUser }>> {
    return this.#http.request<{ user: SotunUser }>("GET", "/v1/auth/me");
  }

  async workspaces(): Promise<Result<WorkspaceEntry[]>> {
    const r = await this.#http.request<{ items?: TenantRow[] }>("GET", "/v1/tenants");
    if (!r.ok) return r;
    const items = (r.value.items ?? []).map((row) => ({
      workspace: { id: row.tenant.id, slug: row.tenant.slug, name: row.tenant.name },
      roles: row.roles,
    }));
    return { ok: true, value: items };
  }

  async createWorkspace(slug: string, name: string): Promise<Result<WorkspaceEntry>> {
    const r = await this.#http.request<TenantRow>("POST", "/v1/tenants", { body: { slug, name } });
    if (!r.ok) return r;
    return {
      ok: true,
      value: {
        workspace: { id: r.value.tenant.id, slug: r.value.tenant.slug, name: r.value.tenant.name },
        roles: r.value.roles,
      },
    };
  }

  /** Join a company with a one-time invite code; returns that workspace. */
  async acceptInvite(token: string): Promise<Result<WorkspaceEntry>> {
    const r = await this.#http.request<{ tenant: TenantRow["tenant"] }>("POST", "/v1/invites/accept", {
      body: { token },
    });
    if (!r.ok) return r;
    const { id, slug, name } = r.value.tenant;
    return { ok: true, value: { workspace: { id, slug, name }, roles: [] } };
  }

  select(workspace: Workspace | null, keep = true): void {
    this.#workspace = workspace;
    // `keep: false` is a passing look (asking a company its name), not the person's choice
    if (keep) remember(workspace?.slug ?? null);
  }

  /** The slug chosen last time in this browser, if any. */
  rememberedSlug(): string | null {
    return remembered();
  }
}
