import { describe, expect, it } from "vitest";
import { confidenceLevel, findDuplicateRef, parseSlip } from "./parser";
import { normalizeSlipText } from "./normalize";

// All fixtures are synthetic: invented names, numbers and layouts.
const SLIP_A = `
بانک ملی ایران
رسید انتقال وجه
مبلغ: ۱,۲۵۰,۰۰۰ ریال
تاریخ: ۱۴۰۴/۰۹/۲۳
ساعت: ۱۴:۳۵
شماره پیگیری: ۸۴۱۲۳۵۹۶۷۰۱۲
از کارت: ۶۰۳۷-۹۹**-****-۱۲۳۴
گیرنده: علی نمونه‌زاده
`;
const SLIP_B = `
Bank Mellat
مبلغ 450000 تومان
تاریخ و ساعت 1404/9/5 - 09:12:44
کد رهگیری
551209873412
شماره مرجع: 99887766
پرداخت کننده: سارا آزمایشی
`;
const SLIP_C = `
بانک صادرات
مبلغ تراکنش
٢٣٠٠٠٠٠
ریال
۲۳ آذر ۱۴۰۴
کارمزد: ۱۲,۰۰۰
موجودی: ۹,۹۹۹,۹۹۹
شناسه پیگیری ۷۷۱۰۴۴۵۲۱۹
`;

describe("normalizeSlipText", () => {
  it("maps Persian and Arabic digits and Arabic letters", () => {
    expect(normalizeSlipText("۱۲۳ ٤٥٦ كيف")).toBe("123 456 کیف");
  });
});

describe("parseSlip", () => {
  it("reads a Melli style slip with rial", () => {
    const f = parseSlip(SLIP_A);
    expect(f.amount?.value).toEqual({ digits: "1250000", unit: "rial" });
    expect(f.amount!.confidence).toBeGreaterThanOrEqual(0.9);
    expect(f.date?.value).toBe("1404/09/23");
    expect(f.time?.value).toBe("14:35");
    expect(f.ref?.value).toBe("841235967012");
    expect(f.card?.value).toEqual(["1234"]);
    expect(f.bank?.value).toBeDefined();
    expect(f.payee?.value).toContain("علی");
  });

  it("never keeps more than the last four card digits", () => {
    const f = parseSlip(SLIP_A);
    expect(JSON.stringify(f)).not.toContain("603799");
  });

  it("reads a toman slip with the label on the next line", () => {
    const f = parseSlip(SLIP_B);
    expect(f.amount?.value).toEqual({ digits: "450000", unit: "toman" });
    expect(f.date?.value).toBe("1404/09/05");
    expect(f.time?.value).toBe("09:12");
    expect(f.ref?.value).toBe("551209873412");
    expect(f.payer?.value).toContain("سارا");
  });

  it("ignores fee and balance when picking the amount", () => {
    const f = parseSlip(SLIP_C);
    expect(f.amount?.value.digits).toBe("2300000");
    expect(f.date?.value).toBe("1404/09/23");
    expect(f.ref?.value).toBe("7710445219");
  });

  it("returns nothing for unrelated text", () => {
    const f = parseSlip("hello world");
    expect(f.amount).toBeUndefined();
    expect(f.ref).toBeUndefined();
    expect(f.card).toBeUndefined();
  });

  it("rejects impossible Jalali dates", () => {
    expect(parseSlip("1404/13/40").date).toBeUndefined();
  });

  it("lowers confidence when no unit word appears", () => {
    const f = parseSlip("مبلغ 1,000,000");
    expect(f.amount!.confidence).toBeLessThanOrEqual(0.72);
  });
});

describe("confidenceLevel", () => {
  it("buckets", () => {
    expect(confidenceLevel(0.95)).toBe("high");
    expect(confidenceLevel(0.8)).toBe("mid");
    expect(confidenceLevel(0.4)).toBe("low");
  });
});

describe("findDuplicateRef", () => {
  const docs = [
    { reference: "841-235-967012", n: 1 },
    { reference: "", n: 2 },
  ];
  it("matches ignoring separators", () => {
    expect(findDuplicateRef("841235967012", docs)?.n).toBe(1);
  });
  it("does not match short or unknown refs", () => {
    expect(findDuplicateRef("12", docs)).toBeUndefined();
    expect(findDuplicateRef("999999", docs)).toBeUndefined();
  });
});

describe("bank messages", () => {
  it.each([
    ["بانک ملت\nواریز: 5,000,000\nحساب: 1234\nمانده: 12,000,000\n05/10/07-10:22", "in", "5000000", "1405/10/07"],
    ["بانک صادرات\nبرداشت:۲,۵۰۰,۰۰۰-\nمانده:۸۰۰,۰۰۰\n1405/10/06", "out", "2500000", "1405/10/06"],
    ["*بانک ملی*\nانتقال:750,000+\nمانده:1,000,000\n05/09/30", "in", "750000", "1405/09/30"],
  ])("%s", (text, direction, digits, date) => {
    const f = parseSlip(text);
    expect([f.direction?.value, f.amount?.value.digits, f.date?.value]).toEqual([direction, digits, date]);
  });
});
