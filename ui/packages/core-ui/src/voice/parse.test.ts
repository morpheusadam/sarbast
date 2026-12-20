import { jalaliToGregorian } from "@sarbast/ui-kit";
import { describe, expect, it } from "vitest";
import { minorToText, parseVoice, textToMinor } from "./parse";

// All fixtures are synthetic: invented names and numbers.
const TODAY = "2026-12-20";
const irt = { base: "IRT", today: TODAY };
const irr = { base: "IRR", today: TODAY };
const iqd = { base: "IQD", today: TODAY };
const amountOf = (text: string, ctx = irt) => parseVoice(text, ctx).amount?.value;
const isoJ = (y: number, m: number, d: number) => {
  const g = jalaliToGregorian(y, m, d);
  return `${g.y}-${String(g.m).padStart(2, "0")}-${String(g.d).padStart(2, "0")}`;
};

describe("spoken Persian numbers", () => {
  it("reads «یک میلیون و دویست و پنجاه هزار»", () => {
    expect(amountOf("یک میلیون و دویست و پنجاه هزار")).toEqual({ minor: "1250000", unit: "IRT" });
  });
  it("reads «۲.۵ میلیون»", () => {
    expect(amountOf("۲.۵ میلیون تومان")).toEqual({ minor: "2500000", unit: "IRT" });
  });
  it("reads «دو و نیم میلیون»", () => {
    expect(amountOf("دو و نیم میلیون تومان")?.minor).toBe("2500000");
  });
  it("reads «صد و بیست تومن» and converts to rial for an IRR book", () => {
    expect(amountOf("صد و بیست تومن")?.minor).toBe("120");
    expect(amountOf("صد و بیست تومن", irr)?.minor).toBe("1200");
  });
  it("reads «یک میلیون و نیم» as 1 500 000", () => {
    expect(amountOf("یک میلیون و نیم تومان")?.minor).toBe("1500000");
  });
  it("reads «نیم میلیون» and a bare «هزار»", () => {
    expect(amountOf("نیم میلیون تومان")?.minor).toBe("500000");
    expect(amountOf("هزار تومان")?.minor).toBe("1000");
  });
  it("reads «هزار و پانصد»", () => {
    expect(amountOf("هزار و پانصد تومان")?.minor).toBe("1500");
  });
  it("reads colloquial forms: شیش, پونزده", () => {
    expect(amountOf("شیش هزار تومن")?.minor).toBe("6000");
    expect(amountOf("پونزده تومن")?.minor).toBe("15");
  });
  it("multiplies a bigger scale over a finished group: «دو هزار میلیون»", () => {
    expect(amountOf("دو هزار میلیون تومان")?.minor).toBe("2000000000");
  });
  it("adds groups: «یک میلیارد و دویست میلیون»", () => {
    expect(amountOf("یک میلیارد و دویست میلیون تومان")?.minor).toBe("1200000000");
  });
  it("ignores zero", () => {
    expect(parseVoice("صفر تومان", irt).amount).toBeUndefined();
  });
  it("has nothing for empty text", () => {
    expect(parseVoice("", irt)).toEqual({});
  });
});

describe("digits and units", () => {
  it("reads Persian, Arabic-Indic and Latin digits the same", () => {
    expect(amountOf("۱۲۵۰۰۰۰ تومان")?.minor).toBe("1250000");
    expect(amountOf("١٢٥٠٠٠٠ ریال", irr)?.minor).toBe("1250000");
    expect(amountOf("1250000 toman")?.minor).toBe("1250000");
  });
  it("strips thousands separators", () => {
    expect(amountOf("1,250,000 تومان")?.minor).toBe("1250000");
    expect(amountOf("۱٬۲۵۰٬۰۰۰ تومان")?.minor).toBe("1250000");
  });
  it("rial to toman divides by ten, half up", () => {
    expect(amountOf("125 ریال")?.minor).toBe("13");
    expect(amountOf("1250 ریال")?.minor).toBe("125");
  });
  it("toman to rial multiplies by ten", () => {
    expect(amountOf("دو میلیون تومان", irr)?.minor).toBe("20000000");
  });
  it("dinar fits an IQD book and is flagged elsewhere", () => {
    const ok = parseVoice("سه هزار دینار", iqd).amount;
    expect(ok?.value).toEqual({ minor: "3000", unit: "IQD" });
    expect(ok!.confidence).toBeGreaterThan(0.9);
    expect(parseVoice("سه هزار دینار", irt).amount!.confidence).toBeLessThanOrEqual(0.5);
  });
  it("keeps a foreign currency with two decimals", () => {
    expect(amountOf("۳۰۰ دلار")).toEqual({ minor: "30000", unit: "USD" });
    expect(amountOf("۲.۵ دلار")).toEqual({ minor: "250", unit: "USD" });
  });
  it("splits glued digits and letters, and reads a leading symbol", () => {
    expect(amountOf("300دلار")).toEqual({ minor: "30000", unit: "USD" });
    expect(amountOf("$300")).toEqual({ minor: "30000", unit: "USD" });
  });
  it("knows euro, dirham and lira", () => {
    expect(amountOf("دو هزار یورو")).toEqual({ minor: "200000", unit: "EUR" });
    expect(amountOf("پنجاه درهم")).toEqual({ minor: "5000", unit: "AED" });
    expect(amountOf("ده لیر")).toEqual({ minor: "1000", unit: "TRY" });
  });
  it("trusts an amount with a unit more than one without", () => {
    const withUnit = parseVoice("دو میلیون تومان", irt).amount!.confidence;
    const without = parseVoice("دو میلیون", irt).amount!.confidence;
    expect(withUnit).toBeGreaterThan(without);
  });
  it("prefers the number next to a money word", () => {
    const f = parseVoice("دریافت از علی رضایی سه نفر ۲۰۰ هزار تومان", irt);
    expect(f.amount?.value.minor).toBe("200000");
    expect(f.party?.value.name).toBe("علی رضایی");
  });
});

describe("other languages", () => {
  it("reads English words and a person", () => {
    const f = parseVoice("received from John Smith two hundred and fifty thousand dinar", iqd);
    expect(f.kind?.value).toBe("receipt");
    expect(f.amount?.value).toEqual({ minor: "250000", unit: "IQD" });
    expect(f.party?.value.name).toBe("john smith");
  });
  it("reads English dollars", () => {
    expect(amountOf("paid 500 dollars")).toEqual({ minor: "50000", unit: "USD" });
  });
  it("reads basic Arabic and Sorani numbers", () => {
    expect(amountOf("ثلاثة ألف دينار", iqd)?.minor).toBe("3000");
    expect(amountOf("سێ هەزار دینار", iqd)?.minor).toBe("3000");
  });
});

describe("kind", () => {
  it.each([
    ["دریافت از علی ۵۰۰ هزار تومان", "receipt"],
    ["پرداخت به علی ۵۰۰ هزار تومان", "payment"],
    ["سند حسابداری ۵۰۰ هزار تومان", "voucher"],
    ["ردیف ۵۰۰ هزار تومان", "line"],
  ])("%s is a %s", (text, kind) => {
    expect(parseVoice(text, irt).kind).toEqual({ value: kind, confidence: 0.95 });
  });
  it("leaves the kind open when no keyword was said", () => {
    expect(parseVoice("پانصد هزار تومان", irt).kind).toBeUndefined();
  });
});

describe("dates", () => {
  it.each([
    ["امروز", "2026-12-20"],
    ["دیروز", "2026-12-19"],
    ["فردا", "2026-12-21"],
    ["پس‌فردا", "2026-12-22"],
    ["yesterday", "2026-12-19"],
  ])("%s", (word, day) => {
    expect(parseVoice(`دریافت ۵۰۰ تومان ${word}`, irt).date?.value).toBe(day);
  });
  it("reads a Jalali numeric date", () => {
    expect(parseVoice("دریافت ۵۰۰ تومان ۱۴۰۴/۰۹/۲۳", irt).date?.value).toBe(isoJ(1404, 9, 23));
    expect(isoJ(1404, 9, 23)).toBe("2025-12-14");
  });
  it("reads a day and month name, with and without the year", () => {
    expect(parseVoice("دریافت ۵۰۰ تومان ۲۳ آذر ۱۴۰۴", irt).date?.value).toBe(isoJ(1404, 9, 23));
    expect(parseVoice("دریافت ۵۰۰ تومان ۲۳ آذر", irt).date?.value).toBe(isoJ(1405, 9, 23));
  });
  it("reads an ISO Gregorian date", () => {
    expect(parseVoice("received 500 dollars 2026-12-18", irt).date?.value).toBe("2026-12-18");
  });
  it("does not read an impossible date, and never takes it for money", () => {
    const f = parseVoice("دریافت ۱۴۰۴/۱۳/۴۰", irt);
    expect(f.date).toBeUndefined();
    expect(f.amount).toBeUndefined();
  });
  it("keeps the numbers of a date out of the amount", () => {
    const f = parseVoice("دریافت از علی ۵۰۰ هزار تومان ۱۴۰۴/۰۹/۲۳", irt);
    expect(f.amount?.value.minor).toBe("500000");
  });
});

describe("party, rate, description", () => {
  it("fills a whole receipt sentence", () => {
    const f = parseVoice("دریافت از علی رضایی دو میلیون و پانصد هزار تومان بابت فاکتور ۱۲ امروز", irt);
    expect(f.kind?.value).toBe("receipt");
    expect(f.party?.value).toEqual({ name: "علی رضایی", query: "علی رضایی" });
    expect(f.amount?.value).toEqual({ minor: "2500000", unit: "IRT" });
    expect(f.date?.value).toBe(TODAY);
    expect(f.description?.value).toBe("بابت فاکتور 12");
  });
  it("keeps an invoice number out of the amount", () => {
    const f = parseVoice("دریافت از علی رضایی بابت فاکتور ۱۲", irt);
    expect(f.amount).toBeUndefined();
    expect(f.description?.value).toBe("بابت فاکتور 12");
  });
  it("fills a foreign payment with a rate", () => {
    const f = parseVoice("پرداخت به محمد کریمی ۳۰۰ دلار نرخ ۶۰۰۰۰ تومان", irt);
    expect(f.kind?.value).toBe("payment");
    expect(f.party?.value.name).toBe("محمد کریمی");
    expect(f.amount?.value).toEqual({ minor: "30000", unit: "USD" });
    expect(f.rate?.value).toBe("60000");
    expect(parseVoice("پرداخت به محمد کریمی ۳۰۰ دلار نرخ ۶۰۰۰۰ تومان", irr).rate?.value).toBe("600000");
    expect(f.description).toBeUndefined();
  });
  it("accepts «نرخ هر دلار»", () => {
    expect(parseVoice("پرداخت ۱۰۰ دلار نرخ هر دلار ۶۱۰۰۰ تومان", irt).rate?.value).toBe("61000");
  });
  it("drops honorifics from the search query but keeps the spoken name", () => {
    const f = parseVoice("دریافت از آقای احمدی ۱۰۰ هزار تومان", irt);
    expect(f.party?.value).toEqual({ name: "آقای احمدی", query: "احمدی" });
  });
  it("has no party when none was said", () => {
    expect(parseVoice("دریافت ۱۰۰ هزار تومان", irt).party).toBeUndefined();
  });
  it("drops the word «مبلغ» from the description", () => {
    const f = parseVoice("دریافت از علی مبلغ ۱۰۰ هزار تومان بابت اجاره", irt);
    expect(f.description?.value).toBe("بابت اجاره");
  });
});

describe("amount text helpers", () => {
  it("shows minor units in the unit's own scale", () => {
    expect(minorToText("30000", "USD")).toBe("300.00");
    expect(minorToText("5", "USD")).toBe("0.05");
    expect(minorToText("1250000", "IQD")).toBe("1250000");
  });
  it("turns typed text back into minor units", () => {
    expect(textToMinor("300.5", "USD")).toBe("30050");
    expect(textToMinor("1,250,000", "IQD")).toBe("1250000");
    expect(textToMinor("abc", "IQD")).toBeNull();
  });
});
