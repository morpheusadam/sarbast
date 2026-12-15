import { setAppLocale } from "@sarbast/i18n";
import { MockTransport } from "@sarbast/mock-backend";
import { App } from "@sarbast/shell";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { modules } from "./composition";

afterEach(() => {
  cleanup();
  act(() => setAppLocale("fa"));
});

function open(path: string) {
  render(<App transport={new MockTransport({ latencyMs: 0 })} modules={modules} history="memory" initialPath={path} />);
}

describe("gold item master", () => {
  it("adds an untagged item and lists it", async () => {
    open("/gold/items");
    await screen.findByTestId("gold-items");
    fireEvent.click(await screen.findByTestId("item-add"));
    const dialog = await screen.findByTestId("item-dialog");
    fireEvent.change(await screen.findByTestId("item-code"), { target: { value: "BR-1" } });
    fireEvent.change(screen.getByTestId("item-name"), { target: { value: "Machine bracelet" } });
    fireEvent.change(screen.getByTestId("item-form"), { target: { value: "untagged" } });
    fireEvent.change(screen.getByTestId("item-karat"), { target: { value: "18" } });
    const form = dialog.querySelector("form");
    expect(form).toBeTruthy();
    fireEvent.submit(form as HTMLFormElement);
    expect(await screen.findByTestId("item-edit-BR-1")).toBeTruthy();
  });
  it("refuses an item without a name", async () => {
    open("/gold/items");
    fireEvent.click(await screen.findByTestId("item-add"));
    const dialog = await screen.findByTestId("item-dialog");
    fireEvent.change(await screen.findByTestId("item-code"), { target: { value: "X-1" } });
    fireEvent.submit(dialog.querySelector("form") as HTMLFormElement);
    await new Promise((res) => setTimeout(res, 80));
    expect(screen.queryByTestId("item-edit-X-1")).toBeNull();
    expect(screen.getByTestId("item-dialog")).toBeTruthy();
  });

  it("shows the photo field when an existing item is edited", async () => {
    open("/gold/items");
    fireEvent.click(await screen.findByTestId("item-add"));
    const dialog = await screen.findByTestId("item-dialog");
    fireEvent.change(await screen.findByTestId("item-code"), { target: { value: "PH-1" } });
    fireEvent.change(screen.getByTestId("item-name"), { target: { value: "Photo ring" } });
    fireEvent.change(screen.getByTestId("item-form"), { target: { value: "untagged" } });
    fireEvent.change(screen.getByTestId("item-karat"), { target: { value: "21" } });
    expect(screen.queryByTestId("photo-field")).toBeNull();
    fireEvent.submit(dialog.querySelector("form") as HTMLFormElement);
    fireEvent.click(await screen.findByTestId("item-edit-PH-1"));
    await screen.findByTestId("item-dialog");
    expect(await screen.findByTestId("photo-field")).toBeTruthy();
  });
  it("lists no drafts on a fresh book", async () => {
    open("/gold/drafts");
    await screen.findByTestId("gold-drafts");
    expect(await screen.findByText("سند موقتی نیست.")).toBeTruthy();
  });
});
