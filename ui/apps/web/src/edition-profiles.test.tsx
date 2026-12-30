import { isMessageKey, setAppLocale, translate } from "@sarbast/i18n";
import { MockTransport } from "@sarbast/mock-backend";
import type { EditionProfile, MenuNode, UiModule } from "@sarbast/sdk";
import { activeMenu, App, menuLeaves, resolveMenu, usePrefs } from "@sarbast/shell";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { modules } from "./composition";

afterEach(() => {
  cleanup();
  act(() => {
    setAppLocale("fa");
    usePrefs.getState().setEditionProfile("");
    usePrefs.getState().setModuleEnabled("gold", true);
  });
});

const profileOf = (id: string): EditionProfile => {
  const p = modules.flatMap((m) => m.profiles ?? []).find((x) => x.id === id);
  if (!p) throw new Error(`no profile ${id}`);
  return p;
};

const walk = (nodes: readonly MenuNode[]): MenuNode[] => nodes.flatMap((n) => [n, ...walk(n.children ?? [])]);
/** Every node of a profile: its menu and the screens only Ctrl+K offers. */
const nodesOf = (p: EditionProfile): MenuNode[] => walk([...p.menu, ...(p.searchOnly ?? [])]);

describe("edition profile manifests", () => {
  it("are exactly general, inventory and gold, one owner each", () => {
    expect(modules.flatMap((m) => (m.profiles ?? []).map((p) => `${m.id}:${p.id}`))).toEqual([
      "core:general",
      "core:inventory",
      "gold:gold",
    ]);
  });
  it("use only message keys that exist and unique node ids", () => {
    for (const id of ["general", "inventory", "gold"]) {
      const p = profileOf(id);
      const nodes = nodesOf(p);
      const keys = [p.labelKey, ...(p.descriptionKey ? [p.descriptionKey] : []), ...nodes.map((n) => n.labelKey)];
      expect(keys.filter((k) => !isMessageKey(k))).toEqual([]);
      const ids = nodes.map((n) => n.id);
      expect(ids.filter((x, i) => ids.indexOf(x) !== i)).toEqual([]);
    }
  });
  it("only point at screens some module really provides", () => {
    const routes = new Set(modules.flatMap((m) => m.routes.map((r) => r.path)));
    for (const id of ["general", "inventory", "gold"]) {
      for (const n of nodesOf(profileOf(id))) {
        if (n.target?.kind === "route")
          expect(
            routes.has(n.target.path) || (n.target.path.startsWith("/settings/") && routes.has("/settings/$section")),
          ).toBe(true);
      }
    }
  });
  it("keep the gold screens only in the gold profile", () => {
    const paths = (id: string) =>
      nodesOf(profileOf(id)).flatMap((n) => (n.target?.kind === "route" ? [n.target.path] : []));
    expect(paths("gold")).toContain("/gold/counter");
    expect(paths("general").some((p) => p.startsWith("/gold"))).toBe(false);
    expect(paths("inventory").some((p) => p.startsWith("/gold"))).toBe(false);
    expect(paths("inventory")).toContain("/cheques");
    expect(paths("general")).toContain("/cheques");
  });
});

describe("menu resolution", () => {
  const Icon = (() => null) as unknown as UiModule["nav"][number]["icon"];
  const mod: UiModule = {
    id: "m",
    nav: [{ id: "a", path: "/a", labelKey: "core.nav.home", icon: Icon, placement: "primary", order: 1 }],
    routes: [],
    commands: [{ id: "c1", labelKey: "core.nav.home", path: "/c", icon: Icon }],
    reports: [
      {
        id: "r1",
        titleKey: "core.nav.home",
        descriptionKey: "core.nav.home",
        groupKey: "core.nav.home",
        icon: Icon,
        path: "/r",
      },
    ],
  };
  const profile: EditionProfile = {
    id: "t",
    labelKey: "core.nav.home",
    menu: [
      {
        id: "s1",
        labelKey: "core.nav.home",
        children: [
          { id: "a", labelKey: "core.nav.home", target: { kind: "route", path: "/a" } },
          { id: "hid", labelKey: "core.nav.home", hidden: true, target: { kind: "route", path: "/a" } },
          {
            id: "deep",
            labelKey: "core.nav.home",
            children: [{ id: "c", labelKey: "core.nav.home", target: { kind: "command", id: "c1" } }],
          },
          { id: "dead", labelKey: "core.nav.home", target: { kind: "route", path: "/nowhere" } },
        ],
      },
      {
        id: "empty",
        labelKey: "core.nav.home",
        children: [{ id: "x", labelKey: "core.nav.home", target: { kind: "report", id: "zz" } }],
      },
      { id: "r", labelKey: "core.nav.home", target: { kind: "report", id: "r1" } },
    ],
  };
  it("nests sections, resolves route, command and report targets, drops hidden, dead and empty nodes", () => {
    const menu = resolveMenu(profile, [mod]);
    expect(menu.map((e) => e.id)).toEqual(["s1", "r"]);
    expect(menuLeaves(menu).map((l) => `${l.id}=${l.path}`)).toEqual(["a=/a", "c=/c", "r=/r"]);
    const s1 = menu[0];
    expect(s1?.kind === "branch" && s1.children.map((c) => c.id)).toEqual(["a", "deep"]);
  });
  it("shows nothing for a module that is not enabled", () => {
    expect(resolveMenu(profile, [])).toEqual([]);
  });
  it("falls back to the plain nav when no profile is active or its tree is empty", () => {
    expect(activeMenu({ profile: undefined, enabled: [mod] })).toBeUndefined();
    expect(activeMenu({ profile: profile, enabled: [] })).toBeUndefined();
    expect(activeMenu({ profile: profile, enabled: [mod] })).toBeDefined();
  });
});

/** The workspace edition the test picked through prefs (empty = the demo gold shop). */
const editionNow = () =>
  (usePrefs.getState().editionProfile || undefined) as "general" | "inventory" | "gold" | undefined;
const mount = (mods: readonly UiModule[] = modules, initialPath?: string) =>
  render(
    <App
      transport={new MockTransport({ latencyMs: 0, edition: editionNow() })}
      modules={mods}
      history="memory"
      initialPath={initialPath}
    />,
  );
const has = (href: string) => document.querySelector(`a[href="${href}"]`) !== null;

describe("the shell follows the active profile", () => {
  it("renders the general tree, without gold", async () => {
    act(() => usePrefs.getState().setEditionProfile("general"));
    mount();
    await screen.findByTestId("profile-menu");
    expect(document.querySelector('[data-testid="profile-menu"]')?.getAttribute("data-profile")).toBe("general");
    expect(has("/cheques")).toBe(true);
    expect(has("/gold/counter")).toBe(false);
  });
  it("renders the sales and inventory tree with the old program's rows only", async () => {
    act(() => usePrefs.getState().setEditionProfile("inventory"));
    mount();
    await screen.findByTestId("profile-menu");
    expect(has("/stock")).toBe(true);
    expect(has("/banks")).toBe(true);
    expect(has("/stock/count")).toBe(false);
    expect(has("/cheques")).toBe(false);
    expect(has("/gold/counter")).toBe(false);
  });
  it("renders the gold edition as a top menu bar with a short quick list", async () => {
    act(() => usePrefs.getState().setEditionProfile("gold"));
    mount();
    await screen.findByTestId("top-menubar");
    expect(screen.getByTestId("topmenu-documents")).toBeTruthy();
    expect(screen.queryByTestId("profile-menu")).toBeNull();
    const quick = await screen.findByTestId("quick-menu");
    expect(quick.querySelector('a[href="/"]')).not.toBeNull();
  });
  it("treats a company with no chosen edition as general (simple accounting)", async () => {
    act(() => usePrefs.getState().setEditionProfile(""));
    mount();
    await screen.findByTestId("profile-menu");
    expect(document.querySelector('[data-testid="profile-menu"]')?.getAttribute("data-profile")).toBe("general");
    expect(screen.queryByTestId("top-menubar")).toBeNull();
    expect(has("/stock/count")).toBe(false);
    expect(has("/gold/counter")).toBe(false);
  });
  it("falls back to the general tree when the profile is unknown", async () => {
    act(() => usePrefs.getState().setEditionProfile("exchange"));
    mount();
    await screen.findByTestId("profile-menu");
    expect(document.querySelector('[data-testid="profile-menu"]')?.getAttribute("data-profile")).toBe("general");
    expect(has("/cheques")).toBe(true);
    expect(has("/stock/count")).toBe(false);
  });
  it("re-words labels through the profile's message overrides", async () => {
    const reworded = modules.map((m) =>
      m.id === "core"
        ? {
            ...m,
            profiles: (m.profiles ?? []).map((p) =>
              p.id === "general" ? { ...p, messageOverrides: { "core.nav.sales": "core.nav.purchases" } } : p,
            ),
          }
        : m,
    );
    setAppLocale("en");
    act(() => usePrefs.getState().setEditionProfile("general"));
    mount(reworded);
    await screen.findByTestId("profile-menu");
    const link = document.querySelector('[data-testid="profile-menu"] a[href="/sales"]');
    expect(link?.textContent).toContain(translate("core.nav.purchases", "en"));
  });
  it("shows the fixed edition in Settings with no way to switch it", async () => {
    act(() => usePrefs.getState().setEditionProfile("inventory"));
    mount(modules, "/settings/modules");
    const current = await screen.findByTestId("edition-current");
    expect(current.getAttribute("data-profile")).toBe("inventory");
    expect(screen.getByTestId("edition-list").querySelectorAll('[role="radio"]')).toHaveLength(0);
    expect(screen.queryByTestId("edition-confirm")).toBeNull();
    const refused = await new MockTransport({ latencyMs: 0 }).call("core.settings.save", {
      section: "edition",
      value: { profile: "general" },
    });
    expect(refused.ok).toBe(false);
  });
  it("first-run setup asks the business type and saves the chosen edition", async () => {
    act(() => usePrefs.getState().setEditionProfile(""));
    mount(modules, "/setup");
    fireEvent.change(await screen.findByTestId("setup-company"), { target: { value: "Test Shop" } });
    fireEvent.click(screen.getByTestId("setup-next"));
    fireEvent.click(await screen.findByTestId("setup-next"));
    const list = await screen.findByTestId("setup-edition-list");
    expect(list.querySelectorAll('[role="radio"]')).toHaveLength(2);
    expect(screen.queryByTestId("setup-edition-general")).toBeNull();
    expect(screen.getByTestId("setup-edition-inventory").getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByTestId("setup-next"));
    await waitFor(() => expect(usePrefs.getState().editionProfile).toBe("inventory"));
  });
});
