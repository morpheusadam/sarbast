import { isMessageKey, setAppLocale } from "@sarbast/i18n";
import { MockTransport } from "@sarbast/mock-backend";
import { App } from "@sarbast/shell";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { modules } from "./composition";

afterEach(() => {
  cleanup();
  act(() => setAppLocale("fa"));
});

describe("module manifests", () => {
  it("use only message keys that exist in the catalog", () => {
    const keys = modules.flatMap((m) => [
      ...m.nav.flatMap((n) => (n.shortLabelKey ? [n.labelKey, n.shortLabelKey] : [n.labelKey])),
      ...m.routes.map((r) => r.titleKey),
    ]);
    expect(keys.filter((k) => !isMessageKey(k))).toEqual([]);
  });
});

describe("hello shell", () => {
  it("renders Persian text with Persian digits", async () => {
    render(<App transport={new MockTransport({ latencyMs: 0 })} modules={modules} history="memory" />);
    expect(await screen.findByText(/سندهای باز/)).toBeTruthy();
    expect(screen.getByTestId("home-open-docs").textContent).toContain("۱۲");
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
});
