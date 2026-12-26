import { isMessageKey, setAppLocale } from "@sarbast/i18n";
import { MockTransport } from "@sarbast/mock-backend";
import { App, usePrefs } from "@sarbast/shell";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { modules } from "./composition";

afterEach(() => {
  cleanup();
  act(() => {
    setAppLocale("fa");
    usePrefs.getState().setModuleEnabled("gold", true);
  });
});

describe("module manifests", () => {
  it("use only message keys that exist in the catalog", () => {
    const keys = modules.flatMap((m) => [
      ...m.nav.flatMap((n) => (n.shortLabelKey ? [n.labelKey, n.shortLabelKey] : [n.labelKey])),
      ...m.routes.map((r) => r.titleKey),
      ...m.nav.flatMap((n) => (n.group ? [n.group.labelKey] : [])),
      ...(m.labelKey ? [m.labelKey] : []),
      ...(m.descriptionKey ? [m.descriptionKey] : []),
      ...(m.reports ?? []).flatMap((r) => [r.titleKey, r.descriptionKey, r.groupKey]),
      ...(m.settingsPages ?? []).flatMap((p) => (p.descriptionKey ? [p.titleKey, p.descriptionKey] : [p.titleKey])),
      ...(m.commands ?? []).map((c) => c.labelKey),
    ]);
    expect(keys.filter((k) => !isMessageKey(k))).toEqual([]);
  });

  it("keep route paths unique across modules", () => {
    const paths = modules.flatMap((m) => m.routes.map((r) => r.path));
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("mark only the gold module as optional", () => {
    expect(modules.filter((m) => m.optional).map((m) => m.id)).toEqual(["gold"]);
  });
});

describe("hello shell", () => {
  it("renders Persian text with Persian digits", async () => {
    render(<App transport={new MockTransport({ latencyMs: 0 })} modules={modules} history="memory" />);
    expect(await screen.findByTestId("home-open-docs", {}, { timeout: 15000 })).toBeTruthy();
    expect((await screen.findByTestId("home-open-docs", {}, { timeout: 15000 })).textContent).toContain("۱۲");
    expect(document.documentElement.dir).toBe("rtl");
    expect(document.documentElement.lang).toBe("fa");
  });

  it("keeps an open draft when the language switches fa -> en -> fa (UXR-R27)", async () => {
    render(<App transport={new MockTransport({ latencyMs: 0 })} modules={modules} history="memory" />);
    const input = (await screen.findByTestId("draft-input")) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "پیش‌نویس ۱۲۳" } });

    act(() => setAppLocale("en"));
    await waitFor(() => expect(document.documentElement.dir).toBe("ltr"));
    expect(screen.getByText("Quick note")).toBeTruthy();
    const after = screen.getByTestId("draft-input") as HTMLInputElement;
    expect(after).toBe(input); // same DOM node: nothing remounted
    expect(after.value).toBe("پیش‌نویس ۱۲۳");

    act(() => setAppLocale("fa"));
    await waitFor(() => expect(document.documentElement.dir).toBe("rtl"));
    expect((screen.getByTestId("draft-input") as HTMLInputElement).value).toBe("پیش‌نویس ۱۲۳");
  });

  it("a gold company keeps its gold menu: the edition is fixed, a device switch does not hide it", async () => {
    render(
      <App
        transport={new MockTransport({ latencyMs: 0 })}
        modules={modules}
        history="memory"
        initialPath="/gold/vouchers"
      />,
    );
    await screen.findByTestId("gold-vouchers");
    act(() => usePrefs.getState().setModuleEnabled("gold", false));
    await waitFor(() => expect(screen.queryByTestId("gold-vouchers")).not.toBeNull());
    act(() => usePrefs.getState().setModuleEnabled("gold", true));
  });
  it("opens the restore confirmation from a kept backup in the list", async () => {
    render(
      <App transport={new MockTransport({ latencyMs: 0, edition: "general" })} modules={modules} history="memory" />,
    );
    await screen.findByTestId("home-open-docs", {}, { timeout: 15000 });
    fireEvent.click(document.querySelector('a[href="/settings"]') as HTMLElement);
    fireEvent.click(await screen.findByRole("link", { name: /backup|پشتیبان/i }));
    const btn = await screen.findByTestId("backup-restore-kept", undefined, { timeout: 8000 });
    fireEvent.click(btn);
    expect(await screen.findByTestId("restore-confirm")).toBeTruthy();
  }, 20000);
});
