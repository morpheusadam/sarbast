import type { AiChatReply, AiDraftPreview, AiDraftRow, AiParse, AiSettings, IntStr, IsoDate } from "@sarbast/client-core";
import type { Store } from "./store";
import { today } from "./store";
import { foldName } from "./util";

/** Local twin of the sb_assist drafts + chat: a rule-based fake, no network, never posts on its own. */
interface MockDraft extends AiDraftRow {
  amount_minor: string;
  party_id: string;
  party: string;
  date: IsoDate;
}
interface AiState {
  settings: AiSettings;
  drafts: MockDraft[];
  seq: number;
}
const state = new WeakMap<object, AiState>();
export const DEFAULT_AI_SETTINGS: AiSettings = {
  "ai.provider": "none",
  "ai.model": "",
  "ai.base_url": "",
  "ai.egress_ack": false,
  "ai.daily_token_cap": "0",
  "ai.retention_days": 30,
  "ai.allow_confirm": false,
  "ai.max_confirm_minor": "0",
  "ai.allowed_kinds": [],
  "ai.egress_warning": null,
};
function of(store: Store): AiState {
  let s = state.get(store);
  if (!s) {
    s = { settings: { ...DEFAULT_AI_SETTINGS }, drafts: [], seq: 0 };
    state.set(store, s);
  }
  return s;
}
const IN = /(received|from|گرفتم|دریافت|وەرگرتم)/i;
const OUT = /(paid to|pay |دادم به|پرداخت)/i;
const COST = /(paid|spent|bought|expense|rent|خرج|هزینه|کرێ)/i;
const digits = (text: string) =>
  text
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
/** Deterministic parse: kind, amount and party candidates from one sentence. */
export function parseSentence(store: Store, text: string) {
  const plain = digits(text);
  const amount = /(\d[\d,]*)/.exec(plain)?.[1]?.replace(/,/g, "") ?? "";
  const kind = OUT.test(plain) ? "payment" : COST.test(plain) ? "expense" : IN.test(plain) ? "receipt" : "unknown";
  const folded = foldName(plain);
  const hits = store.parties.filter((p) => {
    const first = foldName(p.name).split(" ")[0] ?? "";
    return first.length > 1 && folded.includes(first);
  });
  return { kind, amount, hits };
}
export interface AiHooks {
  fail: (code: string, path?: string) => never;
  post: (d: { kind: string; reason: string; amount_minor: string; date: IsoDate }) => { id: string; number: string };
}
export function aiHandlers(store: Store, hooks: AiHooks) {
  const open = () => of(store).drafts;
  const find = (id: string) => {
    const d = open().find((x) => x.draft_id === id);
    if (!d) hooks.fail("not_found", "draft_id");
    return d as MockDraft;
  };
  const row = (d: MockDraft): AiDraftRow => ({
    draft_id: d.draft_id,
    kind: d.kind,
    state: d.state,
    summary: d.summary,
    source: d.source,
    created_at: d.created_at,
    version: d.version,
  });
  return {
    "core.ai.chat": (input: { message: string; locale: string }): AiChatReply => {
      const s = of(store).settings;
      if (s["ai.provider"] === "none") hooks.fail("assistant.no_provider");
      if (s["ai.provider"] === "openai_compat" && !s["ai.egress_ack"]) hooks.fail("assistant.provider_disabled");
      if (!input.message.trim()) hooks.fail("assistant.bad_message", "message");
      const p = parseSentence(store, input.message);
      const base = { provider: s["ai.provider"], steps: 1, stop: "done", flagged: false, confirms_blocked: 0, tokens: 0 };
      if (p.kind === "unknown" || !p.amount)
        return { ...base, reply: "I could not read a kind and an amount. Try: received 200000 from Ali.", tool_trace: [] };
      if (p.hits.length > 1)
        return { ...base, reply: "Which one did you mean?", tool_trace: [{ tool: "sb_assist.party.find", ok: true, code: null, blocked: false }] };
      const a = of(store);
      a.seq += 1;
      const party = p.hits[0];
      const label = party?.name ?? "";
      a.drafts.unshift({
        draft_id: `ai-${a.seq}`,
        kind: p.kind as MockDraft["kind"],
        state: "open",
        summary: `${p.kind} ${p.amount}${label ? ` ${label}` : ""}`,
        source: input.message.slice(0, 200),
        created_at: `${today(store)}T09:00:00Z`,
        version: 1,
        amount_minor: p.amount,
        party_id: party?.id ?? "",
        party: label,
        date: today(store),
      });
      return {
        ...base,
        reply: "Draft ready. Check it and confirm.",
        tool_trace: [{ tool: "sb_assist.draft.create", ok: true, code: null, blocked: false }],
      };
    },
    "core.ai.parse": (input: { text: string }): AiParse => {
      const p = parseSentence(store, input.text);
      const missing = [...(p.kind === "unknown" ? ["kind"] : []), ...(p.amount ? [] : ["amount"])];
      const one = p.hits[0];
      return {
        ok: true,
        data: {
          kind: p.kind,
          confidence: missing.length ? 0.4 : 0.85,
          fields: {
            party: {
              query: input.text,
              party_id: p.hits.length === 1 && one ? one.id : null,
              name: one?.name,
              candidates: p.hits.length > 1 ? p.hits.slice(0, 3).map((h) => ({ party_id: h.id, name: h.name })) : [],
            },
          },
          missing,
          warnings: [],
        },
      };
    },
    "core.ai.draft.list": (input: { state?: string }) => ({
      drafts: open()
        .filter((d) => (input.state ?? "open") === "any" || d.state === (input.state ?? "open"))
        .map(row),
    }),
    "core.ai.draft.preview": (input: { draft_id: string }): AiDraftPreview => {
      const d = find(input.draft_id);
      const m = d.amount_minor as IntStr;
      return {
        draft_id: d.draft_id,
        version: d.version,
        journal:
          d.kind === "receipt"
            ? [
                { side: "debit", ref: "account", amount_minor: m },
                { side: "credit", ref: "party", amount_minor: m },
              ]
            : [
                { side: "debit", ref: d.kind === "payment" ? "party" : "expense", amount_minor: m },
                { side: "credit", ref: "account", amount_minor: m },
              ],
        blocking: d.state === "open" ? [] : ["not_open"],
      };
    },
    "core.ai.draft.confirm": (input: { draft_id: string }) => {
      const d = find(input.draft_id);
      if (d.state === "confirmed") return { draft_id: d.draft_id, state: "confirmed" as const, replayed: true, result: null };
      if (d.state !== "open") hooks.fail("bad_transition");
      // a person pressed Confirm: the normal save runs under their own role
      const out = hooks.post({
        kind: d.kind === "receipt" ? "income" : "expense",
        reason: d.summary,
        amount_minor: d.amount_minor,
        date: d.date,
      });
      d.state = "confirmed";
      return { draft_id: d.draft_id, state: "confirmed" as const, replayed: false, result: out };
    },
    "core.ai.draft.discard": (input: { draft_id: string }) => {
      const d = find(input.draft_id);
      if (d.state === "confirmed") hooks.fail("bad_transition");
      d.state = "discarded";
      return { draft_id: d.draft_id, state: "discarded" as const };
    },
    "core.ai.settings.get": () => ({ settings: { ...of(store).settings } }),
    "core.ai.settings.save": (input: { settings: Partial<AiSettings> }) => {
      const a = of(store);
      const next = { ...a.settings, ...input.settings };
      if (!["none", "fake", "ollama", "openai_compat"].includes(next["ai.provider"])) hooks.fail("validation", "ai.provider");
      const days = Number(next["ai.retention_days"]);
      if (!Number.isInteger(days) || days < 1 || days > 3650) hooks.fail("validation", "ai.retention_days");
      next["ai.egress_warning"] =
        next["ai.provider"] === "openai_compat" && next["ai.base_url"] ? "hosted" : null;
      a.settings = next;
      return { settings: { ...next } };
    },
  };
}
