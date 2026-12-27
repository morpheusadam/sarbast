import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CustomizeButton, DashboardGrid, type DashItem } from "./dashboard-grid";
import { LAYOUT_KEY } from "./layout";

const ITEMS: DashItem[] = [
  { id: "one", label: "One", width: "l", node: <p data-testid="body-one">first</p> },
  { id: "two", label: "Two", width: "s", node: <p data-testid="body-two">second</p> },
];

function Harness() {
  const [editing, setEditing] = useState(false);
  return (
    <>
      <CustomizeButton editing={editing} onToggle={() => setEditing((v) => !v)} />
      <DashboardGrid items={ITEMS} editing={editing} />
    </>
  );
}

beforeEach(() => window.localStorage.removeItem(LAYOUT_KEY));
afterEach(cleanup);

describe("DashboardGrid", () => {
  it("shows no toolbar until customize mode is on", () => {
    render(<Harness />);
    expect(screen.queryByTestId("dash-toolbar-one")).toBeNull();
    fireEvent.click(screen.getByTestId("home-customize"));
    expect(screen.getByTestId("dash-toolbar-one")).toBeTruthy();
    expect(screen.getByTestId("home-customize").getAttribute("aria-pressed")).toBe("true");
  });

  it("hides a card, lists it, brings it back, and persists", () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId("home-customize"));
    fireEvent.click(screen.getByTestId("dash-hide-two"));
    expect(screen.queryByTestId("dash-item-two")).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? "{}").hidden).toEqual(["two"]);
    fireEvent.click(screen.getByTestId("dash-show-two"));
    expect(screen.getByTestId("dash-item-two")).toBeTruthy();
  });

  it("changes width and resets to default", () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId("home-customize"));
    fireEvent.click(screen.getByTestId("dash-width-two-full"));
    expect(screen.getByTestId("dash-item-two").className).toContain("lg:col-span-12");
    fireEvent.click(screen.getByTestId("dash-hide-one"));
    fireEvent.click(screen.getByTestId("home-layout-reset"));
    expect(screen.getByTestId("dash-item-one")).toBeTruthy();
    expect(screen.getByTestId("dash-item-two").className).toContain("lg:col-span-4");
    expect(window.localStorage.getItem(LAYOUT_KEY)).toBeNull();
  });
});
