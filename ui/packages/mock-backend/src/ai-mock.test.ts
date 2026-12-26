import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

type Res<T> = { ok: true; value: T } | { ok: false; error: { kind: string; code?: string } };
const mock = () => new MockTransport({ latencyMs: 0 });
const call = async <T>(t: MockTransport, id: string, input: unknown) =>
  (await t.call(id as never, input as never)) as Res<T>;
type Row = { draft_id: string; kind: string; state: string; version: number };

async function withProvider(t: MockTransport) {
  const s = await call<{ settings: Record<string, unknown> }>(t, "core.ai.settings.get", {});
  if (!s.ok) throw new Error("settings");
  await call(t, "core.ai.settings.save", { settings: { "ai.provider": "fake" } });
}

describe("mock assistant", () => {
  it("is off by default and never lets the assistant confirm by itself", async () => {
    const t = mock();
    const s = await call<{ settings: Record<string, unknown> }>(t, "core.ai.settings.get", {});
    expect(s.ok && s.value.settings["ai.provider"]).toBe("none");
    expect(s.ok && s.value.settings["ai.allow_confirm"]).toBe(false);
    const r = await call(t, "core.ai.chat", { message: "hello", locale: "en", history: [] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("assistant.no_provider");
  });

  it("refuses a hosted provider until the data warning is acknowledged", async () => {
    const t = mock();
    await call(t, "core.ai.settings.save", { settings: { "ai.provider": "openai_compat" } });
    const r = await call(t, "core.ai.chat", { message: "hello", locale: "en", history: [] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("assistant.provider_disabled");
  });

  it("a sentence makes an open draft with a balanced journal; nothing posts until confirm", async () => {
    const t = mock();
    await withProvider(t);
    const r = await call(t, "core.ai.chat", { message: "paid 5000 for tea", locale: "en", history: [] });
    expect(r.ok).toBe(true);
    const list = await call<{ drafts: Row[] }>(t, "core.ai.draft.list", {});
    expect(list.ok && list.value.drafts.length).toBe(1);
    const id = list.ok ? list.value.drafts[0]!.draft_id : "";
    const pv = await call<{ journal: { side: string; amount_minor: string }[] }>(t, "core.ai.draft.preview", {
      draft_id: id,
    });
    expect(pv.ok).toBe(true);
    if (pv.ok) {
      const sum = (side: string) =>
        pv.value.journal.filter((l) => l.side === side).reduce((a, l) => a + BigInt(l.amount_minor), 0n);
      expect(sum("debit")).toBe(sum("credit"));
    }
    const done = await call<{ state: string }>(t, "core.ai.draft.confirm", { draft_id: id, user_said_yes: true });
    expect(done.ok && done.value.state).toBe("confirmed");
    const after = await call<{ drafts: Row[] }>(t, "core.ai.draft.list", {});
    expect(after.ok && after.value.drafts.length).toBe(0);
  });

  it("discard closes a draft without posting", async () => {
    const t = mock();
    await withProvider(t);
    await call(t, "core.ai.chat", { message: "paid 700 for ink", locale: "en", history: [] });
    const list = await call<{ drafts: Row[] }>(t, "core.ai.draft.list", {});
    const id = list.ok ? list.value.drafts[0]!.draft_id : "";
    const d = await call<{ state: string }>(t, "core.ai.draft.discard", { draft_id: id });
    expect(d.ok && d.value.state).toBe("discarded");
    const open = await call<{ drafts: Row[] }>(t, "core.ai.draft.list", {});
    expect(open.ok && open.value.drafts.length).toBe(0);
  });

  it("parse folds Persian digits into the amount", async () => {
    const t = mock();
    const p = await call<{ ok: boolean; data?: { kind: string } }>(t, "core.ai.parse", {
      text: "پرداخت ۵۰۰۰ برای چای",
    });
    expect(p.ok && p.value.ok).toBe(true);
  });

  describe("hosted providers", () => {
    type View = {
      providers: { id: string; free: boolean; enabled: boolean; has_key: boolean; key_source: string | null }[];
    };
    const view = async (t: MockTransport) => {
      const v = await call<View>(t, "core.ai.providers.get", {});
      if (!v.ok) throw new Error("providers.get");
      return v.value.providers;
    };

    it("lists every provider off, paid ones included, with no key", async () => {
      const rows = await view(mock());
      expect(rows.length).toBeGreaterThan(8);
      expect(rows.every((r) => !r.enabled && !r.has_key && r.key_source === null)).toBe(true);
      expect(rows.find((r) => r.id === "gemini")?.free).toBe(true);
      expect(rows.find((r) => r.id === "anthropic")?.free).toBe(false);
      expect(rows.find((r) => r.id === "openai")?.free).toBe(false);
    });

    it("validates keys, stores only a flag, and deletes", async () => {
      const t = mock();
      const bad = await call(t, "core.ai.key.set", { provider: "gemini", key: "short" });
      expect(bad.ok).toBe(false);
      if (!bad.ok) expect(bad.error.code).toBe("assistant.bad_key");
      const ok = await call<{ has_key: boolean }>(t, "core.ai.key.set", { provider: "gemini", key: "k".repeat(24) });
      expect(ok.ok && ok.value.has_key).toBe(true);
      expect(JSON.stringify(await view(t))).not.toContain("kkkkkkkk");
      expect((await view(t)).find((r) => r.id === "gemini")?.has_key).toBe(true);
      const del = await call<{ has_key: boolean }>(t, "core.ai.key.delete", { provider: "gemini" });
      expect(del.ok && del.value.has_key).toBe(false);
    });

    it("tests a connection only with a key", async () => {
      const t = mock();
      const none = await call(t, "core.ai.provider.test", { provider: "groq" });
      expect(none.ok).toBe(false);
      if (!none.ok) expect(none.error.code).toBe("assistant.no_key");
      await call(t, "core.ai.key.set", { provider: "groq", key: "g".repeat(24) });
      const r = await call<{ ok: boolean; provider: string }>(t, "core.ai.provider.test", { provider: "groq" });
      expect(r.ok && r.value.ok).toBe(true);
      expect(r.ok && r.value.provider).toBe("groq");
    });

    it("refuses to enable a provider without the data-warning ack", async () => {
      const t = mock();
      const hosted = {
        chain: ["gemini", "groq"],
        redact_names: false,
        providers: { gemini: { enabled: true, egress_ack: false, model: "" } },
      };
      const r = await call(t, "core.ai.settings.save", { settings: { "ai.provider": "router", "ai.hosted": hosted } });
      expect(r.ok).toBe(false);
    });

    it("the router answers from the first ready provider and names it", async () => {
      const t = mock();
      const hosted = {
        chain: ["gemini", "groq"],
        redact_names: true,
        providers: {
          gemini: { enabled: true, egress_ack: true, model: "" },
          groq: { enabled: true, egress_ack: true, model: "" },
        },
      };
      const saved = await call(t, "core.ai.settings.save", {
        settings: { "ai.provider": "router", "ai.hosted": hosted },
      });
      expect(saved.ok).toBe(true);
      const nokey = await call(t, "core.ai.chat", { message: "hello", locale: "en", history: [] });
      expect(nokey.ok).toBe(false);
      if (!nokey.ok) expect(nokey.error.code).toBe("assistant.no_provider");
      await call(t, "core.ai.key.set", { provider: "groq", key: "g".repeat(24) });
      const r = await call<{ provider: string }>(t, "core.ai.chat", { message: "hello", locale: "en", history: [] });
      expect(r.ok && r.value.provider).toBe("groq");
    });
  });

  it("keeps integration secrets out of every read: only a set / not set flag comes back", async () => {
    const t = mock();
    const none = await call<{ slots: Record<string, boolean> }>(t, "core.secret.status", {});
    expect(none.ok && none.value.slots["credit_pay.password"]).toBe(false);
    const bad = await call(t, "core.secret.set", { slot: "nope", value: "x" });
    expect(bad.ok).toBe(false);
    const set = await call<{ slots: Record<string, boolean> }>(t, "core.secret.set", {
      slot: "credit_pay.password",
      value: "hunter2-secret",
    });
    expect(set.ok && set.value.slots["credit_pay.password"]).toBe(true);
    expect(JSON.stringify(set)).not.toContain("hunter2");
    const gone = await call<{ slots: Record<string, boolean> }>(t, "core.secret.set", {
      slot: "credit_pay.password",
      value: "",
    });
    expect(gone.ok && gone.value.slots["credit_pay.password"]).toBe(false);
  });
});
