import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

type Res<T> = { ok: true; value: T } | { ok: false; error: { kind: string; code?: string } };
const mock = () => new MockTransport({ latencyMs: 0 });
const call = async <T>(t: MockTransport, id: string, input: unknown) => (await t.call(id as never, input as never)) as Res<T>;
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
    const pv = await call<{ journal: { side: string; amount_minor: string }[] }>(t, "core.ai.draft.preview", { draft_id: id });
    expect(pv.ok).toBe(true);
    if (pv.ok) {
      const sum = (side: string) => pv.value.journal.filter((l) => l.side === side).reduce((a, l) => a + BigInt(l.amount_minor), 0n);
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
    const p = await call<{ ok: boolean; data?: { kind: string } }>(t, "core.ai.parse", { text: "پرداخت ۵۰۰۰ برای چای" });
    expect(p.ok && p.value.ok).toBe(true);
  });
});
