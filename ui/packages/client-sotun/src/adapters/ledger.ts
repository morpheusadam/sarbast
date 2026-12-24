/**
 * Ledger package: the chart, account ledgers, manual journals, document list, day and period
 * close, and the audit trail. Each core id maps to one `sb_ledger.*` capability with the same
 * input and output shape; `core.audit.list` reads the engine's `sotun.audit.list`.
 * `core.report.run` stays on the builtin route (REPORT_ROUTES sends the financial reports to
 * `sb_ledger.report.*`).
 */
import type { AdapterMap, Api } from "../registry";

const cap =
  (id: string) =>
  async (input: never, api: Api): Promise<unknown> =>
    api.cap(id, input ?? {});

/** One row of `sotun.audit.list`. */
interface RawAudit {
  id: number | string;
  at: string;
  user_id?: string | null;
  door?: string | null;
  action?: string | null;
  target?: string | null;
  data?: unknown;
}

/** One row of `sotun.member.list`. */
interface RawMember {
  user_id?: string | null;
  display_name?: string | null;
  name?: string | null;
  email?: string | null;
}

type AuditAction = "create" | "post" | "void" | "update" | "login" | "settings" | "approve" | "close";

/** The engine's free-form action names, folded into the contract's fixed set. */
function auditAction(action: string): AuditAction {
  const a = action.toLowerCase();
  if (a.includes("login") || a.includes("session")) return "login";
  if (a.includes("reverse") || a.includes("void") || a.includes("delete")) return "void";
  if (a.includes("post")) return "post";
  if (a.includes("approve")) return "approve";
  if (a.includes("close")) return "close";
  if (a.includes("setup") || a.includes("setting")) return "settings";
  if (a.includes("create")) return "create";
  return "update";
}

export const adapters: AdapterMap = {
  "core.document.list": cap("sb_ledger.document.list"),
  "core.account.list": cap("sb_ledger.account.list"),
  "core.account.save": cap("sb_ledger.account.save"),
  "core.currency.list": cap("sb_ledger.unit.list"),
  "core.currency.save": cap("sb_ledger.unit.save"),
  "core.ledger.get": cap("sb_ledger.ledger.get"),
  "core.journal.post": cap("sb_ledger.journal.post"),
  "core.journal.reverse": (async (input: { entry_id: string; date: string; reason?: string }, api: Api) =>
    api.cap("sb_ledger.journal.reverse", {
      entry_id: input.entry_id,
      date: input.date,
      ...(input.reason ? { memo: input.reason } : {}),
    })) as unknown as ReturnType<typeof cap>,
  "core.journal.get": cap("sb_ledger.journal.get"),
  "core.document.void": (async (input: { id: string; reason?: string }, api: Api) =>
    api.cap("sb_gold.document.void", input)) as unknown as ReturnType<typeof cap>,
  "core.opening.post": cap("sb_ledger.opening.post"),
  "core.close.get": cap("sb_ledger.close.get"),
  "core.close.day": cap("sb_ledger.close.day"),
  "core.close.unlock": cap("sb_ledger.close.unlock"),
  "core.close.year": cap("sb_ledger.close.year"),
  "core.close.period": cap("sb_ledger.close.period"),
  "core.audit.list": async (_input: never, api: Api) => {
    const out = await api.cap<{ items?: RawAudit[] } | RawAudit[]>("sotun.audit.list", { limit: 200 });
    const items = Array.isArray(out) ? out : (out.items ?? []);
    // names are a courtesy: without them the row still says which user id acted
    const members = await api
      .cap<{ items?: RawMember[] }>("sotun.member.list", {})
      .then((m) => m.items ?? [])
      .catch(() => []);
    const names = new Map(members.map((m) => [m.user_id, m.display_name || m.name || m.email]));
    return items.map((e) => {
      const action = e.action ?? "";
      const target = e.target ?? "";
      return {
        id: String(e.id),
        at: e.at,
        user: names.get(e.user_id) || (e.user_id ?? "").slice(0, 8),
        action: auditAction(action),
        entity: target ? (target.split(":")[0] ?? target) : action,
        device: e.door ?? "",
        data: e.data,
      };
    });
  },
};
