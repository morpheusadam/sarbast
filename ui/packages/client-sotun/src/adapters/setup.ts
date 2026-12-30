/**
 * Setup package: the shell hello, first-run setup, the home desk, the dashboard, settings, the
 * inbox and the desk assistant. Each core id maps to one `sb_setup.*` capability with the same
 * input and output shape (docs/decisions/setup-desk.md).
 *
 * `core.system.hello` falls back to the builtin when there is no workspace or no setup app answer.
 */
import type { Company, CompanyCreateInput } from "@sarbast/client-core";
import { type AdapterMap, type Api, builtinAdapters, localToday } from "../registry";

const listItem = (r: Record<string, unknown>) => ({
  id: String(r.id),
  kind: r.kind,
  name: String(r.name ?? ""),
  note: String(r.note ?? ""),
});

const occasion = (r: Record<string, unknown>) => ({
  id: String(r.id),
  name: String(r.name ?? ""),
  day: String(r.day ?? "") as never,
  yearly: r.yearly === true,
});

const notebookEntry = (r: Record<string, unknown>) => ({
  id: String(r.id),
  day: String(r.day ?? "") as never,
  text: String(r.text ?? ""),
  sms_number: String(r.sms_number ?? ""),
  sms_text: String(r.sms_text ?? ""),
});

const reviewMark = (r: Record<string, unknown>) => ({
  id: String(r.id),
  scope: String(r.scope ?? ""),
  ref: String(r.ref ?? ""),
  state: String(r.state ?? "reviewed") as never,
  day: String(r.day ?? "") as never,
  note: String(r.note ?? ""),
});

const cap =
  (id: string) =>
  async (input: never, api: Api): Promise<unknown> =>
    api.cap(id, input ?? {});

/** What the list shows of one company, read from its settings; a company that cannot be read is shown as active. */
async function companyFacts(api: Api, slug: string) {
  const s = await api
    .cap<{ company?: Partial<Company> }>("sb_setup.settings.get", {}, { workspace: slug })
    .catch(() => null);
  const archived = s?.company?.archived === true;
  return {
    archived,
    status: archived ? "archived" : "active",
    email: s?.company?.email ?? "",
    phone: s?.company?.phone ?? "",
  };
}

interface TenantRow {
  tenant: { id: string; slug: string; name: string };
}

/** A URL-safe workspace id from a company name (any script); the random tail keeps it unique. */
export function companySlug(name: string, random: () => number = Math.random): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24)
    .replace(/-+$/, "");
  const tail = Math.floor(random() * 36 ** 5)
    .toString(36)
    .padStart(5, "0");
  return `${base || "company"}-${tail}`;
}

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
  "core.shop.next_number": async (input: { kind: string }, api: Api) => {
    if (input.kind !== "party") return api.cap("sb_setup.number.next", input);
    const { code } = await api.cap<{ code: string }>("sb_party.party.next_code", {});
    return { number: code };
  },
  "core.dashboard.shop": cap("sb_setup.dashboard.shop"),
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
  "core.occasion.list": async (_input: never, api: Api) => {
    const { items } = await api.crud("setup", "occasion").list({ limit: 500, sort: "day" });
    return items.map(occasion);
  },
  "core.occasion.save": async (input: { id?: string; name: string; day: string; yearly: boolean }, api: Api) => {
    const crud = api.crud("setup", "occasion");
    const fields = { name: input.name, day: input.day, yearly: input.yearly };
    if (!input.id) return occasion(await crud.create(fields));
    const old = await crud.get(input.id);
    return occasion(await crud.update(input.id, old.version, fields));
  },
  "core.occasion.delete": async (input: { id: string }, api: Api) => {
    const crud = api.crud("setup", "occasion");
    const old = await crud.get(input.id);
    await crud.delete(input.id, old.version);
    return { ok: true };
  },
  "core.review.list": async (input: { scope: string }, api: Api) => {
    const { items } = await api.crud("setup", "review_mark").list({ limit: 1000, sort: "day" });
    return items.map(reviewMark).filter((m) => m.scope === input.scope);
  },
  "core.review.mark": async (input: { scope: string; ref: string; state: string; note?: string }, api: Api) =>
    reviewMark(
      await api.crud("setup", "review_mark").create({
        scope: input.scope,
        ref: input.ref,
        state: input.state,
        day: localToday(),
        note: input.note ?? "",
      }),
    ),
  "core.notebook.list": async (_input: never, api: Api) => {
    const { items } = await api.crud("setup", "notebook_entry").list({ limit: 500, sort: "-day" });
    return items.map(notebookEntry);
  },
  "core.notebook.save": async (
    input: { id?: string; day: string; text: string; sms_number?: string; sms_text?: string },
    api: Api,
  ) => {
    const crud = api.crud("setup", "notebook_entry");
    const fields = {
      day: input.day,
      text: input.text,
      sms_number: input.sms_number ?? "",
      sms_text: input.sms_text ?? "",
    };
    if (!input.id) return notebookEntry(await crud.create(fields));
    const old = await crud.get(input.id);
    return notebookEntry(await crud.update(input.id, old.version, fields));
  },
  "core.notebook.delete": async (input: { id: string }, api: Api) => {
    const crud = api.crud("setup", "notebook_entry");
    const old = await crud.get(input.id);
    await crud.delete(input.id, old.version);
    return { ok: true };
  },
  "core.settings.get": cap("sb_setup.settings.get"),
  "core.art.get": cap("sb_setup.art.get"),
  "core.art.save": cap("sb_setup.art.save"),
  "core.settings.save": cap("sb_setup.settings.save"),
  "core.device.revoke": cap("sb_setup.device.revoke"),
  "core.backup.run": cap("sb_setup.backup.run"),
  "core.excel.export": cap("sb_excel.export.run"),
  "core.excel.ingest": cap("sb_excel.ingest.run"),
  "core.excel.changeset.get": cap("sb_excel.changeset.get"),
  "core.excel.changeset.list": cap("sb_excel.changeset.list"),
  "core.excel.apply": cap("sb_excel.apply"),
  "core.excel.undo": cap("sb_excel.undo"),
  "core.rates.fetch": cap("sb_setup.rates.fetch"),
  "core.backup.get": cap("sb_setup.backup.get"),
  "core.backup.keep": async (_input: never, api: Api) => api.cap("sb_setup.backup.auto", { force: true }),
  "core.backup.history": cap("sb_setup.backup.history"),
  "core.backup.mirror": cap("sb_setup.backup.mirror"),
  "core.backup.check": cap("sb_setup.backup.check"),
  "core.backup.restore": cap("sb_setup.backup.restore"),
  "core.zhmeryar.read": cap("sb_import.file.read"),
  "core.zhmeryar.commit": cap("sb_import.file.commit"),
  "core.zhmeryar.status": cap("sb_import.file.status"),
  "core.zhmeryar.staff": cap("sb_import.staff.list"),
  // Sotun routes, not capabilities: passwords and invite tokens never reach idempotency records.
  "core.member.invite": async (input: never, api: Api) =>
    api.rest(`/v1/t/${encodeURIComponent(api.workspace()?.slug ?? "")}/invites`, input),
  "core.member.password": async (input: { user_id: string; new_password: string }, api: Api) =>
    api.rest(
      `/v1/t/${encodeURIComponent(api.workspace()?.slug ?? "")}/members/${encodeURIComponent(input.user_id)}/password`,
      { new_password: input.new_password },
    ),
  "core.account.password": async (input: never, api: Api) => api.rest("/v1/auth/password", input),
  "core.account.totp": async (_input: never, api: Api) => api.rest("/v1/auth/totp", undefined, "GET"),
  "core.account.totp_setup": async (input: never, api: Api) => api.rest("/v1/auth/totp/setup", input),
  "core.account.totp_enable": async (input: never, api: Api) => api.rest("/v1/auth/totp/enable", input),
  "core.account.totp_disable": async (input: never, api: Api) => api.rest("/v1/auth/totp/disable", input),
  // Companies are Sotun tenants of this login; a test company is simply another one.
  "core.company.list": async (input: { include_archived?: boolean } | undefined, api: Api) => {
    const r = await api.rest<{ items?: TenantRow[] }>("/v1/tenants", undefined, "GET");
    const open = api.workspace()?.slug;
    const rows = await Promise.all(
      (r.items ?? []).map(async (row) => ({
        slug: row.tenant.slug,
        name: row.tenant.name,
        current: row.tenant.slug === open,
        ...(await companyFacts(api, row.tenant.slug)),
      })),
    );
    return rows.filter((c) => input?.include_archived || !c.archived || c.current);
  },
  // The flag lives in that company's own settings on the server, so every device sees the same
  // list; the company's data is never touched.
  "core.company.archive": async (input: { slug: string; archived: boolean }, api: Api) => {
    if (input.archived && api.workspace()?.slug === input.slug) throw new Error("company is open");
    const s = await api.cap<{ company: Record<string, unknown> }>(
      "sb_setup.settings.get",
      {},
      { workspace: input.slug },
    );
    await api.cap(
      "sb_setup.settings.save",
      { section: "company", value: { ...s.company, archived: input.archived } },
      { workspace: input.slug },
    );
    return { ok: true };
  },
  "core.company.create": async (input: CompanyCreateInput, api: Api) => {
    const name = input.name.trim();
    const r = await api.rest<TenantRow>("/v1/tenants", { slug: companySlug(name), name });
    // The base currency is left to the new company's setup, which asks for it with the country.
    const extra = Object.entries({
      registration_number: input.registration_no,
      tax_id: input.tax_id,
      email: input.email,
      phone: input.phone,
      address: input.address,
      website: input.website,
      fiscal_year_start: input.fiscal_start,
    }).filter(([, v]) => v?.trim());
    if (extra.length > 0) {
      // The company is made by now: an error here would make the user create it twice.
      await api
        .cap(
          "sb_setup.settings.save",
          { section: "company", value: { name, ...Object.fromEntries(extra) } },
          { workspace: r.tenant.slug },
        )
        .catch((e: unknown) => console.warn("company profile not saved", e));
    }
    return { slug: r.tenant.slug, name: r.tenant.name };
  },
  "core.company.switch": async (input: { slug: string }, api: Api) => {
    const r = await api.rest<{ items?: TenantRow[] }>("/v1/tenants", undefined, "GET");
    const hit = (r.items ?? []).find((row) => row.tenant.slug === input.slug);
    if (!hit) throw new Error("company not found");
    api.select({ id: hit.tenant.id, slug: hit.tenant.slug, name: hit.tenant.name });
    return { ok: true };
  },
  "core.inbox.list": cap("sb_setup.inbox.list"),
  "core.inbox.resolve": cap("sb_setup.inbox.resolve"),
  "core.inbox.resolve_many": cap("sb_setup.inbox.resolve_many"),
  "core.assistant.ask": cap("sb_setup.assistant.ask"),
  "core.ai.chat": cap("sb_assist.chat.send"),
  "core.ai.parse": cap("sb_assist.text.parse"),
  "core.ai.purchase.read": cap("sb_assist.purchase.read"),
  "core.ai.draft.list": cap("sb_assist.draft.list"),
  "core.ai.draft.preview": cap("sb_assist.draft.preview"),
  "core.ai.draft.confirm": cap("sb_assist.draft.confirm"),
  "core.ai.draft.discard": cap("sb_assist.draft.discard"),
  "core.ai.settings.get": cap("sb_assist.settings.get"),
  "core.ai.settings.save": cap("sb_assist.settings.save"),
  "core.ai.providers.get": cap("sb_assist.providers.get"),
  "core.ai.key.set": cap("sb_assist.keys.set"),
  "core.ai.key.delete": cap("sb_assist.keys.delete"),
  "core.secret.set": cap("sb_assist.secrets.set"),
  "core.secret.status": cap("sb_assist.secrets.status"),
  "core.ai.provider.test": cap("sb_assist.providers.test"),
  "core.attachment.check": cap("sb_setup.attachment.check"),
  "core.attachment.add": cap("sb_setup.attachment.add"),
  "core.attachment.list": cap("sb_setup.attachment.list"),
  "core.attachment.get": cap("sb_setup.attachment.get"),
  "core.attachment.hide": cap("sb_setup.attachment.hide"),
  "core.attachment.supersede": cap("sb_setup.attachment.supersede"),
  "core.attachment.counts": cap("sb_setup.attachment.counts"),
};
