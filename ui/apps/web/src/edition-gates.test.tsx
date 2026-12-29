import type { Invoice, Item, Party, Result } from "@sarbast/client-core";
import { setAppLocale, translate } from "@sarbast/i18n";
import { MockTransport } from "@sarbast/mock-backend";
import { App, usePrefs } from "@sarbast/shell";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { modules } from "./composition";

afterEach(() => {
  cleanup();
  act(() => {
    setAppLocale("fa");
    usePrefs.getState().setEditionProfile("");
  });
});

/** What Sales & Inventory changed on shared screens: the gold edition keeps what it had. */
const EDITIONS = [
  { edition: "gold", shop: false },
  { edition: "inventory", shop: true },
] as const;

const backend = (edition: "gold" | "inventory") => new MockTransport({ latencyMs: 0, edition });

const must = async <T,>(mt: MockTransport, id: string, input: unknown) => {
  const r: Result<unknown> = await mt.call(id, input);
  if (!r.ok) throw new Error(`${id} ${JSON.stringify(r.error)}`);
  return r.value as T;
};

const mount = (mt: MockTransport, path: string) =>
  render(<App transport={mt} modules={modules} history="memory" initialPath={path} />);

async function aSale(mt: MockTransport) {
  const item = (await must<Item[]>(mt, "core.item.list", {})).find((i) => i.active && Number(i.on_hand) > 5);
  const customer = (await must<Party[]>(mt, "core.party.list", {})).find((p) => p.kind === "customer");
  const base = { party_id: customer?.id, date: "2026-12-02", due_date: "2026-12-02", notes: "", post: true };
  const sale = await must<Invoice>(mt, "core.invoice.save", {
    ...base,
    kind: "sale",
    payments: [],
    lines: [{ item_id: item?.id, qty: "2", unit_price_minor: "1000", discount_minor: "100" }],
  });
  return { sale, base, item };
}

describe.each(EDITIONS)("the $edition edition", ({ edition, shop }) => {
  it("takes a line told in words only in the shop", async () => {
    const mt = backend(edition);
    const { base } = await aSale(mt);
    const r = await mt.call("core.invoice.save", {
      ...base,
      kind: "sale",
      payments: [],
      lines: [{ description: "Delivery", qty: "1", unit_price_minor: "50", discount_minor: "0" }],
    });
    expect(r.ok).toBe(shop);
  });

  it("sends a return with its price and discount outside the shop", async () => {
    const mt = backend(edition);
    const { sale, item } = await aSale(mt);
    const sent: { lines: Record<string, unknown>[] }[] = [];
    const call = mt.call.bind(mt);
    mt.call = ((id: string, input: unknown) => {
      if (id === "core.invoice.save") sent.push(input as (typeof sent)[number]);
      return call(id, input);
    }) as typeof mt.call;
    mount(mt, `/sales/${sale.id}`);
    fireEvent.click(await screen.findByTestId("invoice-return", {}, { timeout: 15000 }));
    fireEvent.click(await screen.findByTestId("return-confirm"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.lines[0]).toEqual(
      shop
        ? { item_id: item?.id, qty: "2" }
        : expect.objectContaining({ unit_price_minor: "1000", discount_minor: "100" }),
    );
  });

  it("shows API keys in the shop only", async () => {
    mount(backend(edition), "/settings/account");
    await screen.findByTestId("settings-account", {}, { timeout: 15000 });
    if (shop) await screen.findByTestId("key-form");
    else await waitFor(() => expect(screen.queryByTestId("key-form")).toBeNull());
  });

  it("opens from the user card what it opened before", async () => {
    mount(backend(edition), "/");
    fireEvent.click(await screen.findByTestId("user-menu", {}, { timeout: 15000 }));
    fireEvent.click(await screen.findByRole("menuitem", { name: translate("shell.user.profile", "fa") }));
    await screen.findByTestId(`settings-${shop ? "account" : "users"}`);
  });

  it("offers the move from Zhmeryar once the shop edition is chosen at first setup", async () => {
    mount(backend(edition), "/setup");
    fireEvent.change(await screen.findByTestId("setup-company", {}, { timeout: 15000 }), {
      target: { value: "Test Co" },
    });
    expect(screen.queryByTestId("setup-zhmeryar")).toBeNull();
    fireEvent.click(screen.getByTestId("setup-next"));
    fireEvent.click(await screen.findByTestId("setup-next"));
    fireEvent.click(await screen.findByTestId(`setup-edition-${edition}`));
    expect(screen.queryByTestId("setup-zhmeryar") !== null).toBe(shop);
  });
});
