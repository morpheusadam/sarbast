import type { Invoice, Item, JournalDetail, Party, Result } from "@sarbast/client-core";
import { setAppLocale, translate } from "@sarbast/i18n";
import { MockTransport } from "@sarbast/mock-backend";
import { App, usePrefs } from "@sarbast/shell";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyAsNewJournal } from "../../../packages/core-ui/src/screens/journal-copy";
import { useDrafts } from "../../../packages/shell/src/drafts";
import { useOverlay } from "../../../packages/shell/src/overlays";
import { modules } from "./composition";

// these checks are about the full screens; the simple pages have their own specs
beforeEach(() => localStorage.setItem("sarbast.shop.screens", "full"));

afterEach(() => {
  localStorage.removeItem("sarbast.shop.screens");
  cleanup();
  act(() => {
    setAppLocale("fa");
    usePrefs.getState().setEditionProfile("");
    useOverlay.getState().close();
    // an unsaved form of one test must not be restored in the next
    useDrafts.setState(useDrafts.getInitialState(), true);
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
        ? { item_id: item?.id, return_seq: 1, qty: "2" }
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
    await screen.findByTestId(`settings-${shop ? "account" : "users"}`, {}, { timeout: 15000 });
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

  it("copies a journal entry's clearing lines outside the shop only", async () => {
    const money = (minor: string) => ({ unit: "IQD", minor });
    const line = (debit: string, credit: string, clearing = false) => ({
      account: "1100",
      party: "",
      debit: money(debit),
      credit: money(credit),
      memo: "",
      clearing,
    });
    copyAsNewJournal({
      id: "j1",
      number: "J-1",
      date: "2026-12-02",
      memo: "copied",
      state: "posted",
      lines: [line("100", "0"), line("0", "100"), line("5", "0", true)],
    } as JournalDetail);
    mount(backend(edition), "/journal");
    await waitFor(
      () => {
        fireEvent.keyDown(document.body, { code: "KeyN", key: "n", altKey: true });
        expect(screen.queryByTestId("journal-account-1")).toBeTruthy();
      },
      { timeout: 15000 },
    );
    await waitFor(() => expect(screen.getByDisplayValue("copied")).toBeTruthy());
    expect(screen.queryByTestId("journal-account-2") === null).toBe(shop);
  });

  it("lists the smart box and the counter in the palette in the shop only", async () => {
    mount(backend(edition), "/");
    fireEvent.click(await screen.findByTestId("palette-open", {}, { timeout: 15000 }));
    const input = await screen.findByTestId("palette-input");
    for (const key of ["core.smart.title", "core.counter.title"] as const) {
      const title = translate(key, "fa");
      fireEvent.change(input, { target: { value: title } });
      // the gold menu has no such page, so only a palette command could have listed it
      await waitFor(() =>
        expect(screen.queryAllByRole("option").some((o) => o.textContent?.includes(title))).toBe(shop),
      );
    }
  });

  it("names the signed-in role on the user card in the shop only", async () => {
    const mt = backend(edition);
    const call = mt.call.bind(mt);
    mt.call = (async (id: string, input: unknown) => {
      const r = await call(id, input);
      if (id !== "core.session.me" || !r.ok) return r;
      return { ...r, value: { ...(r.value as object), display_name: "Sara Test", roles: ["shop.seller"] } };
    }) as typeof mt.call;
    mount(mt, "/");
    const card = await screen.findByTestId("user-menu", {}, { timeout: 15000 });
    const role = translate(shop ? "shell.user.role_seller" : "shell.user.role_owner", "fa");
    await waitFor(() => expect(card.textContent).toContain(role));
    expect(card.textContent?.includes("Sara Test")).toBe(shop);
  });

  it("answers in the old sentences outside the shop, which asks in its smart box", async () => {
    mount(backend(edition), "/");
    await screen.findByTestId("user-menu", {}, { timeout: 15000 });
    fireEvent.keyDown(window, { key: "j", code: "KeyJ", ctrlKey: true });
    if (shop) {
      await screen.findByTestId("smart-text", {}, { timeout: 15000 });
      return;
    }
    fireEvent.click(await screen.findByRole("button", { name: translate("shell.assistant.suggest.cash", "fa") }));
    // the sentence around the amount, as it was before the shop edition
    const [before = ""] = translate("core.assistant.classic.cash", "fa", { amount: "|" }).split("|");
    expect(before.length).toBeGreaterThan(3);
    await waitFor(() => expect(document.body.textContent).toContain(before));
    expect(screen.queryByTestId("smart-text")).toBeNull();
  });
});

it("opens no gold home, and asks no outside service, before a new device knows it is a shop", async () => {
  const asked = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
  const mt = backend("inventory");
  const call = mt.call.bind(mt);
  mt.call = (async (id: string, input: unknown) => {
    // the edition arrives last
    if (id === "core.system.hello") await new Promise((r) => setTimeout(r, 1500));
    return call(id, input);
  }) as typeof mt.call;
  mount(mt, "/");
  await screen.findByTestId("shop-counts", {}, { timeout: 15000 });
  const outside = asked.mock.calls.map(([to]) => String(to instanceof Request ? to.url : to));
  asked.mockRestore();
  expect(outside.filter((to) => to.startsWith("http"))).toEqual([]);
});
