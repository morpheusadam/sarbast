import { describe, expect, it } from "vitest";
import { whatsApp } from "./whatsapp";

const to = (phone: string, preset?: "iran" | "krg" | "custom") => new URL(whatsApp("x", phone, preset)).pathname;

describe("whatsApp", () => {
  it("writes a local number with the company's country code", () => {
    expect(to("0935 000 0001", "iran")).toBe("/989350000001");
    expect(to("۰۹۳۵۰۰۰۰۰۰۱", "iran")).toBe("/989350000001");
    expect(to("07500000001", "krg")).toBe("/9647500000001");
  });
  it("keeps an international number as it is", () => {
    expect(to("+964 750 000 0001", "iran")).toBe("/9647500000001");
    expect(to("00989350000001")).toBe("/989350000001");
  });
  it("lets the sender choose when the country is unknown", () => {
    expect(to("09350000001", "custom")).toBe("/");
    expect(to("", "iran")).toBe("/");
  });
});
