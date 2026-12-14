import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Amount } from "./page";

const text = (html: string) => html.replace(/<[^>]*>/g, "");

describe("Amount (exam row 58)", () => {
  it("puts a real space between the number and the unit", () => {
    expect(text(renderToStaticMarkup(<Amount value="۰" unit="ریال" />))).toBe("۰\u00A0ریال");
    expect(text(renderToStaticMarkup(<Amount value="1,000" unit="IQD" />))).toBe("1,000\u00A0IQD");
  });
  it("prints only the number without a unit", () => {
    expect(text(renderToStaticMarkup(<Amount value="5" />))).toBe("5");
  });
});
