import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarketRateTick, marketRateField, marketRateToggle } from "./market-rate";

afterEach(cleanup);

describe("market rate tick (G-A36: batch and settle rate fields)", () => {
  it("follows the market while the typed text is blank", () => {
    expect(marketRateField("", "1450")).toEqual({ value: "1450", ticked: true, readOnly: true });
  });
  it("keeps a typed manual rate editable", () => {
    expect(marketRateField("1500", "1450")).toEqual({ value: "1500", ticked: false, readOnly: false });
  });
  it("with no market rate the field is always manual", () => {
    expect(marketRateField("", null)).toEqual({ value: "", ticked: false, readOnly: false });
  });
  it("unticking prefills the market value, ticking clears the text", () => {
    expect(marketRateToggle(false, "1450")).toBe("1450");
    expect(marketRateToggle(true, "1450")).toBe("");
  });
  it("the checkbox reports its change", () => {
    const onChange = vi.fn();
    render(<MarketRateTick checked onChange={onChange} testId="tick" />);
    fireEvent.click(screen.getByTestId("tick"));
    expect(onChange).toHaveBeenCalledWith(false);
  });
});
