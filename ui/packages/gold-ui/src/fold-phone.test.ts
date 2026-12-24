import { describe, expect, it } from "vitest";
import { foldPhone } from "./ui";

describe("foldPhone (G-C112)", () => {
  it("folds Persian and Arabic-Indic digits to ASCII and keeps the rest", () => {
    expect(foldPhone("۰۷۵۰ ۱۲۳۴۵۶۷")).toBe("0750 1234567");
    expect(foldPhone("+٩٦٤٧٥٠")).toBe("+964750");
    expect(foldPhone("0750-123")).toBe("0750-123");
  });
});
