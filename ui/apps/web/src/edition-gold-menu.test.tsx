import { isMessageKey, setAppLocale, translate } from "@sarbast/i18n";
import { MockTransport } from "@sarbast/mock-backend";
import type { EditionProfile, MenuNode } from "@sarbast/sdk";
import { App, menuLeaves, resolveMenu, usePrefs } from "@sarbast/shell";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import captions from "./gold-menu-captions.json";
import { modules } from "./composition";

afterEach(() => {
  cleanup();
  act(() => {
    setAppLocale("fa");
    usePrefs.getState().setEditionProfile("");
  });
});

const gold = (): EditionProfile => {
  const p = modules.flatMap((m) => m.profiles ?? []).find((x) => x.id === "gold");
  if (!p) throw new Error("no gold profile");
  return p;
};
const walk = (nodes: readonly MenuNode[]): MenuNode[] => nodes.flatMap((n) => [n, ...walk(n.children ?? [])]);
const leavesOf = (nodes: readonly MenuNode[]) => walk(nodes).filter((n) => !n.children);

/** Tahesab entries Sarbast has no screen for yet: kept in the tree, hidden until the screen exists. */
const HIDDEN: string[] = [];

describe("the gold edition menu tree", () => {
  const nodes = walk(gold().menu);
  it("has the nine Tahesab groups in order and unique node ids", () => {
    expect(gold().menu.map((n) => n.id)).toEqual([
      "file",
      "cash",
      "documents",
      "changes",
      "tags",
      "reports",
      "features",
      "widgets",
      "help",
    ]);
    const ids = nodes.map((n) => n.id);
    expect(ids.filter((x, i) => ids.indexOf(x) !== i)).toEqual([]);
  });
  it("carries every Tahesab entry (19 groups, 134 leaves) plus the commitments and import-wizard screens", () => {
    const ids = nodes.map((n) => n.id).filter((x) => x !== "documents-commitments" && x !== "features-import-wizard");
    expect(ids.sort()).toEqual(Object.keys(captions).sort());
    expect(nodes.filter((n) => n.children).length).toBe(19);
    expect(leavesOf(gold().menu).length).toBe(136);
    const documents = gold().menu.find((n) => n.id === "documents");
    expect(documents?.children?.some((n) => n.target?.kind === "route" && n.target.path === "/gold/commitments")).toBe(
      true,
    );
  });
  it("words every node with the Tahesab caption in Persian", () => {
    for (const n of nodes) {
      if (n.id === "documents-commitments" || n.id === "features-import-wizard") continue;
      expect(translate(n.labelKey as never, "fa"), n.id).toBe((captions as Record<string, string>)[n.id]);
    }
  });
  it("uses only existing message keys and has every label in all six languages", () => {
    for (const n of nodes) {
      expect(isMessageKey(n.labelKey), n.id).toBe(true);
      for (const lang of ["fa", "en", "ckb", "ar", "tr", "fr"] as const) {
        const text = translate(n.labelKey as never, lang);
        expect(text.length, `${n.id} ${lang}`).toBeGreaterThan(0);
        expect(text, `${n.id} ${lang}`).not.toBe(n.labelKey);
      }
    }
  });
  it("hides only the entries without a screen, every other leaf resolves to a real destination", () => {
    const leaves = leavesOf(gold().menu);
    expect(
      leaves
        .filter((n) => n.hidden)
        .map((n) => n.id)
        .sort(),
    ).toEqual([...HIDDEN].sort());
    const routes = new Set(modules.flatMap((m) => m.routes.map((r) => r.path)));
    const commands = new Set(modules.flatMap((m) => (m.commands ?? []).map((c) => c.id)));
    const reports = new Set(modules.flatMap((m) => (m.reports ?? []).map((r) => r.id)));
    for (const n of leaves.filter((x) => !x.hidden)) {
      const t = n.target;
      expect(t, n.id).toBeDefined();
      if (t?.kind === "route") {
        const settings = t.path.startsWith("/settings/") ? routes.has("/settings/$section") : false;
        expect(routes.has(t.path) || settings, `${n.id} ${t.path}`).toBe(true);
      }
      if (t?.kind === "command") expect(commands.has(t.id), n.id).toBe(true);
      if (t?.kind === "report") expect(reports.has(t.id), n.id).toBe(true);
    }
    const resolved = new Set(menuLeaves(resolveMenu(gold(), modules)).map((l) => l.id));
    expect(leaves.filter((n) => !n.hidden && !resolved.has(n.id)).map((n) => n.id)).toEqual([]);
  });
});

const open = (id: string) => {
  const el = screen.getByTestId(`topmenu-${id}`);
  fireEvent.pointerDown(el, { button: 0, pointerType: "mouse" });
  fireEvent.mouseDown(el, { button: 0 });
  fireEvent.mouseUp(el, { button: 0 });
  fireEvent.click(el);
};

describe("the shell draws the gold edition as a top menu bar and a short quick list", () => {
  it("shows the nine Tahesab groups in the top bar, nests sub-menus and opens a shell panel from a leaf", async () => {
    act(() => usePrefs.getState().setEditionProfile("gold"));
    render(<App transport={new MockTransport({ latencyMs: 0 })} modules={modules} history="memory" />);
    const bar = await screen.findByTestId("top-menubar");
    expect(bar.getAttribute("data-profile")).toBe("gold");
    for (const id of ["file", "cash", "documents", "changes", "tags", "reports", "features", "widgets", "help"]) {
      expect(screen.getByTestId(`topmenu-${id}`), id).toBeTruthy();
    }
    // The old always-open tree is gone.
    expect(screen.queryByTestId("profile-menu")).toBeNull();
    // A nested sub-menu opens inside its dropdown and holds real destinations.
    open("file");
    const sub = await screen.findByTestId("topmenu-file-services");
    fireEvent.click(sub);
    const devices = await screen.findByTestId("topmenu-file-services-mobile");
    expect(devices.getAttribute("href")).toBe("/settings/devices");
  });
  it("opens an overlay (search palette) from a dropdown leaf", async () => {
    act(() => usePrefs.getState().setEditionProfile("gold"));
    render(<App transport={new MockTransport({ latencyMs: 0 })} modules={modules} history="memory" />);
    await screen.findByTestId("top-menubar");
    open("features");
    fireEvent.click(await screen.findByTestId("topmenu-features-search"));
    await screen.findByRole("dialog");
  });
  it.each(["reports-daybook", "reports-account-summary"])("the %s menu entry opens its report", async (leaf) => {
    act(() => usePrefs.getState().setEditionProfile("gold"));
    render(<App transport={new MockTransport({ latencyMs: 0 })} modules={modules} history="memory" />);
    await screen.findByTestId("top-menubar");
    open("reports");
    fireEvent.click(await screen.findByTestId(`topmenu-${leaf}`));
    await screen.findByTestId("report-view");
  });
  it("keeps the right sidebar to the Tahesab quick list plus Home", async () => {
    act(() => usePrefs.getState().setEditionProfile("gold"));
    render(<App transport={new MockTransport({ latencyMs: 0 })} modules={modules} history="memory" />);
    const quick = await screen.findByTestId("quick-menu");
    expect(quick.getAttribute("data-profile")).toBe("gold");
    const rows = quick.querySelectorAll("a,button");
    expect(rows.length).toBe(1 + gold().quickMenu!.filter((q) => q !== "divider").length);
    expect(quick.querySelectorAll('[role="separator"]').length).toBe(1);
    expect(quick.querySelector('a[href="/"]')).not.toBeNull();
    // The full tree is not repeated in the sidebar.
    expect(quick.querySelector('a[href="/gold/commitments"]')).toBeNull();
  });
  it("gives every quick-list row its own screen, so a click lights up that row alone", async () => {
    act(() => usePrefs.getState().setEditionProfile("gold"));
    render(<App transport={new MockTransport({ latencyMs: 0 })} modules={modules} history="memory" />);
    const quick = await screen.findByTestId("quick-menu");
    const hrefs = [...quick.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(new Set(hrefs).size).toBe(hrefs.length);
    fireEvent.click(quick.querySelector('a[href="/gold/tags/new"]')!);
    await screen.findByRole("dialog");
    const lit = () => [...quick.querySelectorAll('a[aria-current="page"]')].map((a) => a.getAttribute("href"));
    expect(lit()).toEqual(["/gold/tags/new"]);
  });
  it("every quick-list row points at a node of the gold tree", () => {
    const ids = new Set(walk(gold().menu).map((n) => n.id));
    for (const q of gold().quickMenu ?? []) if (q !== "divider") expect(ids.has(q.node), q.node).toBe(true);
  });
});
