import { describe, expect, it } from "vitest";
import type { Money } from "@sarbast/client-core";
import { shareBalances, shareLinks } from "./share";
import { picturesToPdf } from "./statement-pdf";

describe("sharing", () => {
  it("keeps the country code for WhatsApp and reads Persian digits", () => {
    const links = shareLinks("+۹۸ 935 000-0001", "سلام & مانده");
    expect(links.whatsapp).toBe(`https://wa.me/989350000001?text=${encodeURIComponent("سلام & مانده")}`);
    expect(links.sms).toContain("sms:+989350000001?&body=");
  });

  it("does not guess the country of a local number", () => {
    expect(shareLinks("09350000001", "x").whatsapp).toBe("https://wa.me/?text=x");
    expect(shareLinks("0098 9350000001", "x").whatsapp).toBe("https://wa.me/989350000001?text=x");
  });

  it("tells every open currency, not only the one on screen", () => {
    const iqd = { unit: "IQD", minor: "0" } as Money;
    const usd = { unit: "USD", minor: "400" } as Money;
    const toman = { unit: "IRT", minor: "-90" } as Money;
    const today = "2026-05-20";
    expect(shareBalances([usd, toman], iqd, 3, "", today)).toEqual({ date: today, cells: [usd, toman] });
    // a past period of an account with several currencies still states what is open today
    expect(shareBalances([usd], iqd, 2, "2026-03-01", today)).toEqual({ date: today, cells: [usd] });
  });

  it("dates a one-currency balance of a past period with that day", () => {
    const then = { unit: "IQD", minor: "1500" } as Money;
    expect(shareBalances([], then, 1, "2026-03-01", "2026-05-20")).toEqual({ date: "2026-03-01", cells: [then] });
  });

  it("writes a PDF whose table of objects points at the objects", () => {
    const page = { jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), width: 1240, height: 1754 };
    const text = String.fromCharCode(...picturesToPdf([page, page]));
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("/Count 2");
    const table = Number(/startxref\n(\d+)/.exec(text)?.[1]);
    expect(text.slice(table, table + 4)).toBe("xref");
    const offsets = [...text.slice(table).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(8);
    offsets.forEach((at, i) => expect(text.slice(at).startsWith(`${i + 1} 0 obj`)).toBe(true));
  });
});
