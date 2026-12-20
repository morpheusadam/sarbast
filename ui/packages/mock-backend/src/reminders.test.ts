import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

type Res<T> = { ok: true; value: T } | { ok: false; error: { kind: string; code?: string } };
type Run = { enabled: boolean; sent: number; already: number; no_phone: number };
type Rule = { enabled: boolean; days: string };

describe("instalment due-date reminders (mock twin of sb_money.reminder)", () => {
  it("is off by default, validates days, and never repeats for the same due date", async () => {
    const t = new MockTransport({ latencyMs: 0 });
    const rule = (await t.call("core.instalment.reminder_settings", {})) as Res<Rule>;
    expect(rule).toEqual({ ok: true, value: { enabled: false, days: "3" } });

    const off = (await t.call("core.instalment.reminder_send", {})) as Res<Run>;
    expect(off).toEqual({ ok: true, value: { enabled: false, sent: 0, already: 0, no_phone: 0 } });

    const bad = (await t.call("core.instalment.reminder_save", { enabled: true, days: "0" })) as Res<Rule>;
    expect(bad.ok).toBe(false);

    const saved = (await t.call("core.instalment.reminder_save", { enabled: true, days: "3650" })) as Res<Rule>;
    expect(saved.ok).toBe(false);

    const ok = (await t.call("core.instalment.reminder_save", { enabled: true, days: "30" })) as Res<Rule>;
    expect(ok).toEqual({ ok: true, value: { enabled: true, days: "30" } });

    const date = "2000-01-01";
    const first = (await t.call("core.instalment.reminder_send", { date })) as Res<Run>;
    const again = (await t.call("core.instalment.reminder_send", { date })) as Res<Run>;
    if (!first.ok || !again.ok) throw new Error("send failed");
    expect(first.value.enabled).toBe(true);
    expect(again.value.sent).toBe(0);
    expect(again.value.already).toBe(first.value.sent + first.value.already);
  });
});
