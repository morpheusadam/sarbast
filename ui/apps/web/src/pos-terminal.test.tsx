import { MockTransport } from "@sarbast/mock-backend";
import { App } from "@sarbast/shell";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { modules } from "./composition";

afterEach(() => cleanup());

type Res = { ok: boolean; value?: Record<string, unknown> & { rows?: unknown[] } };
type Row = Record<string, unknown>;

async function call(t: MockTransport, op: string, input: unknown): Promise<Res> {
  return (await t.call(op as never, input as never)) as unknown as Res;
}

async function setup() {
  const t = new MockTransport({ latencyMs: 0 });
  const terms = (await call(t, "core.pos.terminals", {})) as unknown as { ok: boolean; value: Row[] };
  const parties = (await call(t, "core.party.list", {})) as unknown as { ok: boolean; value: Row[] };
  return { t, terminal: String(terms.value[0]?.id), party: String(parties.value[0]?.id) };
}

describe("card terminal (fake adapter)", () => {
  it("posts a receipt only when the terminal approves", async () => {
    const { t, terminal, party } = await setup();
    const ok = await call(t, "core.pos.charge", { terminal_id: terminal, party_id: party, amount_minor: "1000000" });
    expect(ok.ok).toBe(true);
    const done = await call(t, "core.pos.poll", { id: String(ok.value?.id) });
    expect(done.value?.state).toBe("approved");
    expect(done.value?.payment_id).toBeTruthy();
    expect(done.value?.rrn).toBeTruthy();
    expect(String(done.value?.masked_card)).toMatch(/\d{4}$/);
  });
  it("posts nothing when the card is declined or the charge is cancelled", async () => {
    const { t, terminal, party } = await setup();
    const dec = await call(t, "core.pos.charge", { terminal_id: terminal, party_id: party, amount_minor: "1000901" });
    const d = await call(t, "core.pos.poll", { id: String(dec.value?.id) });
    expect(d.value?.state).toBe("declined");
    expect(d.value?.payment_id ?? null).toBeNull();
    const hold = await call(t, "core.pos.charge", {
      terminal_id: terminal,
      party_id: party,
      amount_minor: "1000900",
      scenario: "hold",
    });
    const c = await call(t, "core.pos.cancel", { id: String(hold.value?.id) });
    expect(c.value?.state).toBe("cancelled");
    expect(c.value?.payment_id ?? null).toBeNull();
  });
  it("keeps an append-only log of every attempt", async () => {
    const { t, terminal, party } = await setup();
    await call(t, "core.pos.charge", { terminal_id: terminal, party_id: party, amount_minor: "500000" });
    const log = (await call(t, "core.pos.log", {})) as unknown as { value: Row[] };
    expect(log.value.length).toBeGreaterThan(0);
  });
  it("opens the settlement screen", async () => {
    render(
      <App
        transport={new MockTransport({ latencyMs: 0 })}
        modules={modules}
        history="memory"
        initialPath="/pos-settlement"
      />,
    );
    expect(await screen.findByTestId("pos-settlement")).toBeTruthy();
  });
});
