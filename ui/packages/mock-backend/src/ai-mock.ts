import type {
  AiChatReply,
  AiDraftPreview,
  AiDraftRow,
  AiHosted,
  AiParse,
  AiProviderRow,
  AiProvidersView,
  AiSettings,
  IntStr,
  IsoDate,
} from "@sarbast/client-core";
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
  /** Provider ids that have a key; the key text itself is never kept, like the real keychain path. */
  keys: Set<string>;
  drafts: MockDraft[];
  seq: number;
}
const state = new WeakMap<object, AiState>();
/** The presets the server ships (id, label, free flag, default model, sample models). */
/** Integration secrets kept apart from settings and lists (the server keeps them in the OS keychain). */
const SECRET_SLOTS: string[] = ["credit_pay.client_secret", "credit_pay.password"];

const PRESETS: readonly {
  id: string;
  label: string;
  free: boolean;
  model: string;
  models: string[];
  verified: boolean;
  env: string;
}[] = [
  {
    id: "gemini",
    label: "Google Gemini",
    free: true,
    model: "gemini-3.1-flash-lite",
    models: ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"],
    verified: true,
    env: "GEMINI_API_KEY",
  },
  {
    id: "openrouter",
    label: "OpenRouter (free models)",
    free: true,
    model: "google/gemma-4-31b-it:free",
    models: ["google/gemma-4-31b-it:free", "z-ai/glm-5.3:free"],
    verified: true,
    env: "OPENROUTER_API_KEY",
  },
  {
    id: "groq",
    label: "Groq",
    free: true,
    model: "openai/gpt-oss-120b",
    models: ["openai/gpt-oss-120b", "openai/gpt-oss-20b"],
    verified: true,
    env: "GROQ_API_KEY",
  },
  {
    id: "cerebras",
    label: "Cerebras",
    free: true,
    model: "gpt-oss-120b",
    models: ["gpt-oss-120b"],
    verified: true,
    env: "CEREBRAS_API_KEY",
  },
  {
    id: "github",
    label: "GitHub Models",
    free: true,
    model: "openai/gpt-4.1-mini",
    models: [],
    verified: false,
    env: "GITHUB_MODELS_API_KEY",
  },
  {
    id: "gemini_openai",
    label: "Google Gemini (OpenAI-compatible)",
    free: true,
    model: "gemini-3.1-flash-lite",
    models: ["gemini-3.1-flash-lite"],
    verified: true,
    env: "GEMINI_API_KEY",
  },
  { id: "ollama", label: "Ollama (local)", free: true, model: "qwen3:8b", models: [], verified: true, env: "" },
  {
    id: "anthropic",
    label: "Anthropic Claude",
    free: false,
    model: "claude-haiku-5-5",
    models: ["claude-haiku-5-5", "claude-sonnet-5-5"],
    verified: true,
    env: "ANTHROPIC_API_KEY",
  },
  {
    id: "openai",
    label: "OpenAI GPT",
    free: false,
    model: "gpt-6-luna",
    models: ["gpt-6-luna", "gpt-6.1-terra"],
    verified: true,
    env: "OPENAI_API_KEY",
  },
  {
    id: "mistral",
    label: "Mistral",
    free: false,
    model: "mistral-small-latest",
    models: ["mistral-small-latest"],
    verified: true,
    env: "MISTRAL_API_KEY",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    free: false,
    model: "deepseek-flash",
    models: ["deepseek-flash"],
    verified: true,
    env: "DEEPSEEK_API_KEY",
  },
];
export const DEFAULT_AI_HOSTED: AiHosted = { chain: PRESETS.map((p) => p.id), providers: {}, redact_names: false };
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
  "ai.hosted": DEFAULT_AI_HOSTED,
  "ai.egress_warning": null,
};
function of(store: Store): AiState {
  let s = state.get(store);
  if (!s) {
    s = { settings: { ...DEFAULT_AI_SETTINGS }, keys: new Set(), drafts: [], seq: 0 };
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
function slotOf(a: AiState, id: string) {
  return a.settings["ai.hosted"].providers[id] ?? { enabled: false, egress_ack: false, model: "" };
}
/** The first provider in the chain that is switched on, consented and has a key (or is local). */
function firstReady(a: AiState): string | null {
  for (const id of a.settings["ai.hosted"].chain) {
    const slot = slotOf(a, id);
    if (slot.enabled && (id === "ollama" || a.keys.has(id))) return id;
  }
  return null;
}
function providersView(a: AiState): AiProvidersView {
  const h = a.settings["ai.hosted"];
  const rows: AiProviderRow[] = h.chain.flatMap((id) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return [];
    const slot = slotOf(a, id);
    const local = id === "ollama";
    return [
      {
        id,
        label: p.label,
        local,
        free: p.free,
        wire: local ? "ollama" : "openai",
        default_model: p.model,
        models: p.models,
        models_verified: p.verified,
        docs_url: `https://example.invalid/docs/${id}`,
        key_url: local ? "" : `https://example.invalid/keys/${id}`,
        env: p.env || null,
        enabled: slot.enabled,
        egress_ack: local ? true : slot.egress_ack,
        model: slot.model,
        has_key: !local && a.keys.has(id),
        key_source: !local && a.keys.has(id) ? ("keychain" as const) : null,
        cooldown_secs: 0,
      },
    ];
  });
  return { provider: a.settings["ai.provider"], redact_names: h.redact_names, providers: rows };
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
      const answered = s["ai.provider"] === "router" ? firstReady(of(store)) : s["ai.provider"];
      if (!answered) hooks.fail("assistant.no_provider");
      if (!input.message.trim()) hooks.fail("assistant.bad_message", "message");
      const p = parseSentence(store, input.message);
      const base = {
        provider: answered as string,
        steps: 1,
        stop: "done",
        flagged: false,
        confirms_blocked: 0,
        tokens: 0,
      };
      if (p.kind === "unknown" || !p.amount)
        return {
          ...base,
          reply: "I could not read a kind and an amount. Try: received 200000 from Ali.",
          tool_trace: [],
        };
      if (p.hits.length > 1)
        return {
          ...base,
          reply: "Which one did you mean?",
          tool_trace: [{ tool: "sb_assist.party.find", ok: true, code: null, blocked: false }],
        };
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
      if (d.state === "confirmed")
        return { draft_id: d.draft_id, state: "confirmed" as const, replayed: true, result: null };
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
    "core.ai.providers.get": (): AiProvidersView => providersView(of(store)),
    "core.ai.key.set": (input: { provider: string; key: string }) => {
      const p = PRESETS.find((x) => x.id === input.provider && x.id !== "ollama");
      if (!p) hooks.fail("assistant.unknown_provider", "provider");
      const k = input.key.trim();
      if (k.length < 8 || k.length > 512 || /\s/.test(k)) hooks.fail("assistant.bad_key", "key");
      of(store).keys.add(input.provider);
      return { provider: input.provider, has_key: true };
    },
    "core.ai.key.delete": (input: { provider: string }) => {
      if (!PRESETS.some((x) => x.id === input.provider && x.id !== "ollama"))
        hooks.fail("assistant.unknown_provider", "provider");
      of(store).keys.delete(input.provider);
      return { provider: input.provider, has_key: false };
    },
    "core.secret.status": () => ({
      slots: Object.fromEntries(SECRET_SLOTS.map((s) => [s, of(store).keys.has(`secret:${s}`)])),
    }),
    "core.secret.set": (input: { slot: string; value: string }) => {
      if (!SECRET_SLOTS.includes(input.slot)) hooks.fail("secret.unknown_slot", "slot");
      const v = input.value;
      if (v.length > 512 || [...v].some((ch) => ch.charCodeAt(0) < 32)) hooks.fail("secret.bad_value", "value");
      if (v === "") of(store).keys.delete(`secret:${input.slot}`);
      else of(store).keys.add(`secret:${input.slot}`);
      return { slots: Object.fromEntries(SECRET_SLOTS.map((s) => [s, of(store).keys.has(`secret:${s}`)])) };
    },
    "core.ai.provider.test": (input: { provider: string }) => {
      const p = PRESETS.find((x) => x.id === input.provider);
      if (!p) hooks.fail("assistant.unknown_provider", "provider");
      const a = of(store);
      if (p.id !== "ollama" && !a.keys.has(p.id)) hooks.fail("assistant.no_key");
      return { ok: true, provider: p.id, model: a.settings["ai.hosted"].providers[p.id]?.model || p.model, ms: 12 };
    },
    "core.ai.settings.get": () => ({ settings: { ...of(store).settings } }),
    "core.ai.settings.save": (input: { settings: Partial<AiSettings> }) => {
      const a = of(store);
      const next = { ...a.settings, ...input.settings };
      if (!["none", "fake", "ollama", "openai_compat", "router"].includes(next["ai.provider"]))
        hooks.fail("validation", "ai.provider");
      const hosted = next["ai.hosted"] ?? DEFAULT_AI_HOSTED;
      for (const id of hosted.chain) if (!PRESETS.some((p) => p.id === id)) hooks.fail("validation", "ai.hosted");
      for (const [id, slot] of Object.entries(hosted.providers))
        if (slot.enabled && !slot.egress_ack && id !== "ollama") hooks.fail("validation", "ai.hosted");
      const days = Number(next["ai.retention_days"]);
      if (!Number.isInteger(days) || days < 1 || days > 3650) hooks.fail("validation", "ai.retention_days");
      next["ai.egress_warning"] = next["ai.provider"] === "openai_compat" && next["ai.base_url"] ? "hosted" : null;
      a.settings = next;
      return { settings: { ...next } };
    },
  };
}
