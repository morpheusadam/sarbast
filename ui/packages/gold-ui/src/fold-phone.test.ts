import { describe, expect, it } from "vitest";
import { foldPhone } from "./ui";

describe("foldPhone (G-C112)", () => {
  it("folds Persian and Arabic-Indic digits to ASCII and keeps the rest", () => {
    expect(foldPhone("۰۷۵۰ ۱۲۳۴۵۶۷")).toBe("0750 1234567");
    expect(foldPhone("+٩٦٤٧٥٠")).toBe("+964750");
    expect(foldPhone("0750-123")).toBe("0750-123");
  });
});

describe("wholesale new-party phone (G-C109)", () => {
  const raw = import.meta.glob("./wholesale.tsx", { query: "?raw", import: "default", eager: true }) as Record<
    string,
    string
  >;
  const src = Object.values(raw)[0] ?? "";
  it("is a tel field, so TextField folds Persian digits to ASCII as typed", () => {
    expect(src).toMatch(/inputMode="tel"/);
    expect(foldPhone("۰۷۷۰ ۸۸۸ ۱۲۳۴")).toBe("0770 888 1234");
  });
});
