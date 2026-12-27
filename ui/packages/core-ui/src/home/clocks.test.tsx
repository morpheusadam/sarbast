import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { setAppLocale } from "@sarbast/i18n";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ClocksWidget } from "./clocks";

const KEY = "sarbast.home.clocks";

beforeEach(() => {
  window.localStorage.removeItem(KEY);
  setAppLocale("en");
});
afterEach(() => {
  cleanup();
  setAppLocale("fa");
});

describe("ClocksWidget", () => {
  it("shows Persian digits in fa", () => {
    setAppLocale("fa");
    render(<ClocksWidget />);
    expect(screen.getByTestId("clock-system-time").textContent).toMatch(/[۰-۹]/);
  });

  it("shows system time plus Iraq and Turkey by default", () => {
    render(<ClocksWidget />);
    expect(screen.getByTestId("widget-clocks")).toBeTruthy();
    expect(screen.getByTestId("clock-system-time").textContent).toMatch(/\d{2}:\d{2}:\d{2}/);
    expect(screen.getByTestId("clock-2-city").textContent).toMatch(/Iraq/);
    expect(screen.getByTestId("clock-3-city").textContent).toMatch(/T[üu]rkiye|Turkey/);
  });

  it("editing a clock picks a zone from the search list and persists it", () => {
    const first = render(<ClocksWidget />);
    fireEvent.click(screen.getByTestId("clock-2-city"));
    fireEvent.change(screen.getByTestId("clock-search"), { target: { value: "japan" } });
    fireEvent.click(screen.getByTestId("clock-option-Asia/Tokyo"));
    expect(screen.getByTestId("clock-2-city").textContent).toMatch(/Japan/);
    expect(JSON.parse(window.localStorage.getItem(KEY) ?? "[]")).toEqual(["Asia/Tokyo", "Europe/Istanbul"]);
    first.unmount();
    render(<ClocksWidget />);
    expect(screen.getByTestId("clock-2-city").textContent).toMatch(/Japan/);
    expect(screen.getByTestId("clock-3-city").textContent).toMatch(/T[üu]rkiye|Turkey/);
  });
});
