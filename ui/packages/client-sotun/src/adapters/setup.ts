/**
 * Setup package: the shell hello, first-run setup, the home desk, the dashboard, settings, the
 * inbox and the desk assistant. Each core id maps to one `sb_setup.*` capability with the same
 * input and output shape (docs/decisions/setup-desk.md).
 *
 * `core.session.unlock` keeps the builtin fallback in ../registry.ts: the backend has no PIN lock.
 * `core.system.hello` falls back to the builtin when there is no workspace or no setup app answer.
 */
import { type AdapterMap, type Api, builtinAdapters } from "../registry";

const listItem = (r: Record<string, unknown>) => ({
  id: String(r.id),
  kind: r.kind,
  name: String(r.name ?? ""),
  note: String(r.note ?? ""),
});

const cap =
  (id: string) =>
  async (input: never, api: Api): Promise<unknown> =>
    api.cap(id, input ?? {});

interface Hello {
  company_name?: string;
  server_version?: unknown;
}

export const adapters: AdapterMap = {
  "core.system.hello": async (input: never, api: Api) => {
    const builtin = () => builtinAdapters["core.system.hello"]!(input, api);
    if (!api.workspace()) return builtin();
    // A backend without the setup app (or an older one) answers with something else: keep the shell up.
    const hello = await api.cap<Hello>("sb_setup.system.hello", {}).catch(() => null);
    if (!hello || typeof hello.server_version !== "string") return builtin();
    return { ...hello, company_name: hello.company_name || (api.workspace()?.name ?? "") };
  },
  "core.system.update": cap("sb_setup.system.update"),
  "core.setup.complete": cap("sb_setup.setup.complete"),
  "core.home.desk": cap("sb_setup.home.desk"),
  "core.dashboard.get": cap("sb_setup.dashboard.get"),
  "core.list.list": async (_input: never, api: Api) => {
    const { items } = await api.crud("setup", "list_item").list({ limit: 500, sort: "name" });
    return items.map(listItem);
  },
  "core.list.save": async (input: { id?: string; kind: string; name: string; note?: string }, api: Api) => {
    const crud = api.crud("setup", "list_item");
    const fields = { kind: input.kind, name: input.name, note: input.note ?? "" };
    if (!input.id) return listItem(await crud.create(fields));
    const old = await crud.get(input.id);
    return listItem(await crud.update(input.id, old.version, fields));
  },
  "core.list.delete": async (input: { id: string }, api: Api) => {
    const crud = api.crud("setup", "list_item");
    const old = await crud.get(input.id);
    await crud.delete(input.id, old.version);
    return { ok: true };
  },
  "core.settings.get": cap("sb_setup.settings.get"),
  "core.settings.save": cap("sb_setup.settings.save"),
  "core.backup.run": cap("sb_setup.backup.run"),
  "core.backup.get": cap("sb_setup.backup.get"),
  "core.backup.restore": cap("sb_setup.backup.restore"),
  // Sotun routes, not capabilities: passwords and invite tokens never reach idempotency records.
  "core.member.invite": async (input: never, api: Api) =>
    api.rest(`/v1/t/${encodeURIComponent(api.workspace()?.slug ?? "")}/invites`, input),
  "core.member.password": async (input: { user_id: string; new_password: string }, api: Api) =>
    api.rest(
      `/v1/t/${encodeURIComponent(api.workspace()?.slug ?? "")}/members/${encodeURIComponent(input.user_id)}/password`,
      { new_password: input.new_password },
    ),
  "core.account.password": async (input: never, api: Api) => api.rest("/v1/auth/password", input),
  "core.inbox.list": cap("sb_setup.inbox.list"),
  "core.inbox.resolve": cap("sb_setup.inbox.resolve"),
  "core.assistant.ask": cap("sb_setup.assistant.ask"),
};
