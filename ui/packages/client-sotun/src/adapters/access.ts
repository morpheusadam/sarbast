/**
 * The signed-in person: who they are, ending the session, the lock screen, their profile, the
 * staff of the company and the keys for other programs. All are Sotun routes, not capabilities:
 * passwords and secrets never reach idempotency records.
 */
import type { ApiKey, SessionMe } from "@sarbast/client-core";
import { SotunError } from "../errors";
import type { AdapterMap, Api } from "../registry";

interface MeRow {
  email: string;
  display_name: string;
}

/** Older builds answer `{ user }`, newer ones the user's fields at the top. */
type MeBody = MeRow & { user?: MeRow; features?: string[] };

interface TokenRow {
  id: string;
  name: string;
  prefix: string;
  tenant_id: string | null;
  read_only?: boolean;
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
}

const me = async (api: Api) => {
  const body = await api.rest<MeBody>("/v1/auth/me", undefined, "GET");
  return { user: body.user ?? body, features: body.features ?? [] };
};

const member = (api: Api, userId: string) =>
  `/v1/t/${encodeURIComponent(api.workspace()?.slug ?? "")}/members/${encodeURIComponent(userId)}`;

export const adapters: AdapterMap = {
  "core.session.me": async (_input: never, api: Api): Promise<SessionMe> => {
    const [who, tenants] = await Promise.all([
      me(api),
      api.rest<{ items?: { tenant: { slug: string }; roles: string[] }[] }>("/v1/tenants", undefined, "GET"),
    ]);
    const slug = api.workspace()?.slug;
    return {
      display_name: who.user.display_name,
      email: who.user.email,
      roles: tenants.items?.find((t) => t.tenant.slug === slug)?.roles ?? [],
      lock: "password",
      can_edit_profile: who.features.includes("profile"),
      can_read_only_key: who.features.includes("token_read_only"),
    };
  },

  "core.session.logout": async (_input: never, api: Api) => {
    await api.rest("/v1/auth/logout", {});
    api.select(null);
    return { ok: true };
  },

  // The password is checked by signing in once without touching the cookie; the session that
  // makes is ended at once. An account with a second step answers "code required" only when the
  // password was right.
  "core.session.unlock": async (input: { secret: string }, api: Api) => {
    const { user } = await me(api);
    try {
      const made = await api.rest<{ token?: string }>(
        "/v1/auth/login",
        { email: user.email, password: input.secret },
        "POST",
        { credentials: "omit" },
      );
      if (made.token)
        await api.rest("/v1/auth/logout", {}, "POST", {
          credentials: "omit",
          headers: { authorization: `Bearer ${made.token}` },
        });
      return { ok: true };
    } catch (e) {
      if (!(e instanceof SotunError)) throw e;
      const code = e.envelope.params?.backend_code;
      if (code === "auth.totp_required") return { ok: true };
      if (e.envelope.code === "auth_required" || code === "auth.invalid_credentials") return { ok: false };
      throw e;
    }
  },

  "core.account.profile": async (input: never, api: Api) => {
    await api.rest("/v1/auth/me", input, "PATCH");
    return { ok: true };
  },

  "core.member.remove": async (input: { user_id: string }, api: Api) => {
    await api.rest(member(api, input.user_id), undefined, "DELETE");
    return { ok: true };
  },

  "core.token.list": async (_input: never, api: Api): Promise<ApiKey[]> => {
    const body = await api.rest<TokenRow[] | { items?: TokenRow[] }>("/v1/auth/tokens", undefined, "GET");
    const rows = Array.isArray(body) ? body : (body.items ?? []);
    const here = api.workspace()?.id;
    return rows
      .filter((t) => t.tenant_id === here)
      .map((t) => ({
        id: t.id,
        name: t.name,
        prefix: t.prefix,
        read_only: t.read_only === true,
        created_at: t.created_at,
        last_used_at: t.last_used_at,
        expires_at: t.expires_at,
      }));
  },

  // A key made here works on this company only.
  "core.token.create": async (input: { name: string; expires_in_days: number; read_only: boolean }, api: Api) =>
    api.rest<{ id: string; token: string }>("/v1/auth/tokens", {
      name: input.name,
      expires_in_days: input.expires_in_days,
      tenant_id: api.workspace()?.id,
      ...(input.read_only ? { read_only: true } : {}),
    }),

  "core.token.revoke": async (input: { id: string }, api: Api) => {
    await api.rest(`/v1/auth/tokens/${encodeURIComponent(input.id)}`, undefined, "DELETE");
    return { ok: true };
  },
};
