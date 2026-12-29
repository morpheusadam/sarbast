import { describe, expect, test } from "vitest";
import { isQuestion, parseSentence, type SentenceLists } from "./sentence";

const lists: SentenceLists = {
  base: "IRT",
  today: "2026-03-25",
  items: [
    { id: "pot", name: "قابلمه استیل" },
    { id: "pan", name: "ماهیتابه" },
    { id: "glass", name: "لیوان" },
    { id: "rice", name: "برنج" },
    { id: "mnj", name: "مەنجەڵ" },
  ],
  parties: [
    { id: "ahmadi", name: "علی احمدی" },
    { id: "rezaei", name: "رضایی" },
    { id: "karim", name: "کاک کەریم" },
  ],
  accounts: [
    { id: "till", name: "صندوق", kind: "cash" },
    { id: "melli", name: "بانک ملی", kind: "bank" },
  ],
};

const read = (text: string) => {
  const s = parseSentence(text, lists);
  if (!s) return null;
  return {
    kind: s.kind,
    ...(s.amount ? { amount: s.amount.minor } : {}),
    ...(s.party ? { party: s.party.id } : {}),
    ...(s.lines.length ? { lines: s.lines.map((l) => `${l.item.id}x${l.qty}`).join(" ") } : {}),
    ...(s.account ? { account: s.account.id } : {}),
    ...(s.toAccount ? { to: s.toAccount.id } : {}),
    ...(s.reason ? { reason: s.reason } : {}),
  };
};

describe("sentences in Persian", () => {
  test.each([
    [
      "فروختم ۳ تا قابلمه به احمدی ۲ میلیون نقد",
      { kind: "sale", amount: "2000000", party: "ahmadi", lines: "potx3", account: "till" },
    ],
    ["۵۰۰ هزار تومن اجاره دادم", { kind: "expense", amount: "500000", reason: "اجاره" }],
    [
      "از رضایی یک میلیون گرفتم کارت به کارت",
      { kind: "receipt", amount: "1000000", party: "rezaei", account: "melli" },
    ],
    ["به رضایی ۲ میلیون و ۵۰۰ هزار تومان دادم", { kind: "payment", amount: "2500000", party: "rezaei" }],
    ["خرید دو عدد ماهیتابه و پنج تا لیوان از رضایی", { kind: "purchase", party: "rezaei", lines: "panx2 glassx5" }],
    ["۲ کیلو برنج فروختم ۳۰۰ هزار", { kind: "sale", amount: "300000", lines: "ricex2" }],
    ["قبض برق ۴۵۰ هزار", { kind: "expense", amount: "450000", reason: "قبض برق" }],
    ["انتقال ۵ میلیون از صندوق به بانک", { kind: "transfer", amount: "5000000", account: "till", to: "melli" }],
    [
      "از بانک ملی به صندوق یک میلیون منتقل کردم",
      { kind: "transfer", amount: "1000000", account: "melli", to: "till" },
    ],
    [
      "آقای احمدی ۷۰۰ هزار واریز کرد دریافت شد",
      { kind: "receipt", amount: "700000", party: "ahmadi", account: "melli" },
    ],
  ])("%s", (text, expected) => {
    expect(read(text)).toEqual(expected);
  });
});

describe("sentences in Sorani Kurdish", () => {
  test.each([
    ["٣ دانە مەنجەڵم فرۆشت بە کەریم ٢ ملیۆن", { kind: "sale" }],
    ["لە کەریم ٥٠٠ هەزار وەرمگرت", { kind: "receipt", party: "karim" }],
    ["کرێی دوکان ٣٠٠ هەزار دامە", { kind: "expense" }],
  ])("%s", (text, expected) => {
    expect(read(text)).toMatchObject(expected);
  });
});

test("questions are not records", () => {
  for (const q of ["امروز چقدر فروختم؟", "کی بیشتر از همه بدهکاره", "از قابلمه چند تا مونده", "ئەمڕۆ چەندم فرۆشت"]) {
    expect(isQuestion(q)).toBe(true);
    expect(parseSentence(q, lists)).toBeNull();
  }
  expect(parseSentence("سود این ماه", lists)).toBeNull();
  expect(parseSentence("چک‌های هفته بعد", lists)).toBeNull();
});

test("a price per piece is marked", () => {
  expect(parseSentence("۳ تا لیوان دونه‌ای ۵۰ هزار فروختم", lists)).toMatchObject({ each: true });
});
