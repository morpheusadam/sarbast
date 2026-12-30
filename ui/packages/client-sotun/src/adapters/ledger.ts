/**
 * Ledger package: the chart, account ledgers, manual journals, document list, day and period
 * close, and the audit trail. Each core id maps to one `sb_ledger.*` capability with the same
 * input and output shape; `core.audit.list` reads the engine's `sotun.audit.list`.
 * `core.report.run` stays on the builtin route (REPORT_ROUTES sends the financial reports to
 * `sb_ledger.report.*`).
 */
import type { AuditQuery } from "@sarbast/client-core";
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
  kind?: string | null;
  doc_id?: string | null;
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
  if (a.includes("reverse") || a.includes("void") || a.includes("delete") || a.includes("reject")) return "void";
  if (a.includes("post")) return "post";
  if (a.includes("approve")) return "approve";
  if (a.includes("close")) return "close";
  if (a.includes("setup") || a.includes("setting")) return "settings";
  if (a.includes("create")) return "create";
  return "update";
}

export const adapters: AdapterMap = {
  "core.document.list": cap("sb_ledger.document.list"),
  "core.shop.profit_simple": cap("sb_ledger.profit.simple"),
  "core.account.list": cap("sb_ledger.account.list"),
  "core.account.save": cap("sb_ledger.account.save"),
  "core.currency.list": cap("sb_ledger.unit.list"),
  "core.currency.save": cap("sb_ledger.unit.save"),
  "core.ledger.get": cap("sb_ledger.ledger.get"),
  "core.ledger.page": cap("sb_ledger.ledger.page"),
  "core.journal.draft_list": cap("sb_ledger.journal.draft_list"),
  "core.journal.draft_save": cap("sb_ledger.journal.draft_save"),
  "core.journal.draft_post": cap("sb_ledger.journal.draft_post"),
  "core.journal.draft_delete": cap("sb_ledger.journal.draft_delete"),
  "core.journal.post": cap("sb_ledger.journal.post"),
  "core.journal.reverse": (async (input: { entry_id: string; date: string; reason?: string }, api: Api) =>
    api.cap("sb_ledger.journal.reverse", {
      entry_id: input.entry_id,
      date: input.date,
      ...(input.reason ? { memo: input.reason } : {}),
    })) as unknown as ReturnType<typeof cap>,
  "core.journal.get": cap("sb_ledger.journal.get"),
  "core.journal.approve": cap("sb_ledger.journal.approve"),
  "core.journal.reject": cap("sb_ledger.journal.reject"),
  "core.document.void": (async (input: { id: string; reason?: string }, api: Api) =>
    api.cap("sb_gold.document.void", input)) as unknown as ReturnType<typeof cap>,
  "core.opening.post": cap("sb_ledger.opening.post"),
  "core.close.get": cap("sb_ledger.close.get"),
  "core.close.day": cap("sb_ledger.close.day"),
  "core.close.unlock": cap("sb_ledger.close.unlock"),
  "core.close.year": cap("sb_ledger.close.year"),
  "core.close.period": cap("sb_ledger.close.period"),
  "core.years.list": cap("sb_ledger.year.list"),
  "core.years.close": cap("sb_ledger.year.close"),
  "core.audit.list": async (input: AuditQuery | undefined, api: Api) => {
    const out = await api.cap<{ items?: RawAudit[]; next_before_id?: number | string | null }>("sb_setup.audit.list", {
      ...input,
    });
    const items = out.items ?? [];
    // names are a courtesy: without them the row still says which user id acted
    const members = await api
      .cap<{ items?: RawMember[] }>("sotun.member.list", {})
      .then((m) => m.items ?? [])
      .catch(() => []);
    const names = new Map(members.map((m) => [m.user_id, m.display_name || m.name || m.email]));
    return {
      items: items.map((e) => {
        const action = e.action ?? "";
        const target = e.target ?? "";
        return {
          id: String(e.id),
          at: e.at,
          user: names.get(e.user_id) || (e.user_id ?? "").slice(0, 8),
          user_id: e.user_id ?? "",
          action: auditAction(action),
          entity: e.kind || (target ? (target.split(":")[0] ?? target) : action),
          kind: e.kind ?? "",
          doc_id: e.doc_id ?? "",
          device: e.door ?? "",
          data: e.data,
        };
      }),
      next_before_id: out.next_before_id == null ? null : String(out.next_before_id),
    };
  },
};
