/**
 * One sentence of a shopkeeper («فروختم ۳ تا قابلمه به احمدی ۲ میلیون نقد») to the form it means: a sale,
 * purchase, receipt, payment, expense or transfer, with goods, people and money accounts taken from the
 * shop's own lists. Anything that is not a thing to record is a question. Offline, no model.
 */
import { isNumberToken, readNumber } from "../voice/numbers";
import { foldText, parseVoice, takeDate, tokenize, UNIT_WORDS } from "../voice/parse";

export type SentenceKind = "sale" | "purchase" | "receipt" | "payment" | "expense" | "transfer";

export interface Named {
  id: string;
  name: string;
}

export interface SentenceLists {
  base: string;
  /** ISO Gregorian date of the business day. */
  today: string;
  items: readonly Named[];
  parties: readonly Named[];
  accounts: readonly (Named & { kind: "cash" | "bank" })[];
}

export interface SentenceLine {
  item: Named;
  /** Decimal text. */
  qty: string;
}

export interface Sentence {
  kind: SentenceKind;
  /** Integer minor units of `unit`; the total for a sale or purchase. */
  amount?: { minor: string; unit: string };
  /** The amount was said per piece («دونه‌ای ۲۰۰»). */
  each?: boolean;
  date?: string;
  party?: Named;
  lines: SentenceLine[];
  /** How it was paid; absent for on account. */
  method?: "cash" | "card" | "bank";
  account?: Named;
  toAccount?: Named;
  /** What an expense was for. */
  reason?: string;
}

/** Spelling folded the same way for sentences and for names: no half spaces, one yeh and kaf. */
export const foldName = (text: string) =>
  foldText(text)
    .replace(/\u200c/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const words = (s: string) => s.split(" ");
const QUESTION = words(
  "چقدر چقد چندتا چند کی کیا کدوم کدام چی چه آیا who what how which show چەند کێ چی کام کامە چەندم چەندمان چەندە",
);
const SELL = words("فروختم فروختیم فروش فروخت sold sell sale فرۆشتم فرۆشتمان فرۆشت فرۆش");
const BUY = words("خریدم خریدیم خرید خریده bought buy purchase کڕیم کڕیمان کڕین");
const GOT = words("گرفتم گرفتیم دریافت دریافتی وصول received receipt got وەرمگرت وەرگرت وەرگرتن");
const GAVE = words("دادم دادیم پرداخت پرداختم زدم ریختم paid pay gave دامە دام پارەمدا");
const SPEND = words("هزینه خرج expense spent خەرجی خەرج");
const MOVE = words("انتقال منتقل transfer moved گواستمەوە");
/** Things a shop pays for without there being a person in its books. */
const COSTS = words(
  "اجاره کرایه برق آب گاز تلفن اینترنت قبض حقوق دستمزد ناهار شام صبحانه چای حمل باربری پیک تعمیر تعمیرات مالیات عوارض بیمه تبلیغات نظافت rent salary electricity water internet lunch کرێ کارەبا ئاو مووچە",
);
const CASH = words("نقد نقدی نقداً صندوق دخل cash کاش نەقد قاصە");
const CARD = words("کارت کارتخوان پوز card pos کارتەوە");
const BANK = words("بانک بانکی حساب حواله واریز bank بانک");
const COUNT_WORDS = new Set(
  words("تا عدد دانه دونه عددی کیلو کیلوگرم گرم متر لیتر بسته کارتن جفت دست شاخه حلقه دانە دەنک کیلۆ pcs x kg"),
);
const EACH = /دانه ای|دونه ای|دانه‌ای|دونه‌ای|هر کدام|هر کدوم|هرکدوم|هر دانه|هر دونه|هر عدد|each|apiece|هەر دانەیەک/;

const has = (tokens: readonly string[], list: readonly string[]) => tokens.some((t) => list.includes(t));

/** A question or a request to see something, not a thing to record. */
export function isQuestion(text: string): boolean {
  return /[?؟]/.test(text) || has(tokenize(foldName(text)), QUESTION);
}

/** Endings a word may carry: «مەنجەڵم», «لیوانها», «ماهیتابه‌ای». */
const SUFFIXES = new Set(["", "م", "مان", "ێک", "ەک", "ان", "ها", "های", "ی", "ای"]);
const same = (token: string, word: string) => token.startsWith(word) && SUFFIXES.has(token.slice(word.length));

/** The position of `name` as whole words in `tokens`, or -1. */
function find(tokens: readonly string[], name: readonly string[], used: readonly boolean[]): number {
  for (let i = 0; i + name.length <= tokens.length; i++)
    if (name.every((w, j) => same(tokens[i + j] ?? "", w) && !used[i + j])) return i;
  return -1;
}

/** The number that ends right before `end` (after a count word, if one is there). */
function quantityBefore(tokens: readonly string[], end: number): { qty: string; from: number } | null {
  let stop = end;
  while (stop > 0 && COUNT_WORDS.has(tokens[stop - 1] ?? "")) stop--;
  for (let from = Math.max(0, stop - 5); from < stop; from++) {
    if (!isNumberToken(tokens[from] ?? "")) continue;
    const run = readNumber(tokens, from);
    if (run && run.to + 1 === stop) {
      const { n, d } = run.value;
      const whole = n / d;
      const thousandths = ((n % d) * 1000n) / d;
      const frac = thousandths ? `.${String(thousandths).padStart(3, "0").replace(/0+$/, "")}` : "";
      return { qty: `${whole}${frac}`, from };
    }
  }
  return null;
}

function goods(tokens: readonly string[], items: readonly Named[], used: boolean[]): SentenceLine[] {
  const found: (SentenceLine & { at: number })[] = [];
  const byLength = items
    .map((item) => ({ item, name: tokenize(foldName(item.name)) }))
    .filter((x) => x.name.length > 0)
    .sort((a, b) => b.name.length - a.name.length);
  // Whole names first, then the first word of a longer name («قابلمه» for «قابلمه استیل ۲۴»).
  for (const head of [false, true]) {
    for (const { item, name } of byLength) {
      const wanted = head ? name.slice(0, 1) : name;
      if (head && (name.length < 2 || (wanted[0] ?? "").length < 3)) continue;
      if (found.some((f) => f.item.id === item.id)) continue;
      const at = find(tokens, wanted, used);
      if (at < 0) continue;
      const count = quantityBefore(tokens, at);
      if (head && !count) continue;
      for (let i = count?.from ?? at; i < at + wanted.length; i++) used[i] = true;
      found.push({ item, qty: count?.qty ?? "1", at });
    }
  }
  return found.sort((a, b) => a.at - b.at).map(({ item, qty }) => ({ item, qty }));
}

const TITLES = new Set(words("آقای آقا خانم خانوم حاج حاجی مهندس دکتر کاک mr mrs"));

/** The person the sentence names: the whole name, else one of its words next to «به» or «از». */
function person(tokens: readonly string[], parties: readonly Named[], used: readonly boolean[]): Named | undefined {
  let best: { party: Named; score: number } | undefined;
  for (const party of parties) {
    const name = tokenize(foldName(party.name)).filter((w) => !TITLES.has(w));
    if (name.length === 0) continue;
    let score = 0;
    if (find(tokens, name, used) >= 0) score = 10 + name.length;
    else {
      for (const word of name) {
        if (word.length < 3) continue;
        const at = find(tokens, [word], used);
        if (at < 0) continue;
        let before = at - 1;
        while (TITLES.has(tokens[before] ?? "")) before--;
        const marked = ["به", "از", "برای", "to", "from", "بۆ", "لە"].includes(tokens[before] ?? "");
        score = Math.max(score, (marked ? 5 : 1) + (word === name.at(-1) ? 1 : 0));
      }
    }
    if (score > (best?.score ?? 0)) best = { party, score };
  }
  return best?.party;
}

/** The words of an expense that say what it was for. */
function reasonOf(tokens: readonly string[], used: readonly boolean[]): string {
  const skip = new Set([
    ...GAVE,
    ...SPEND,
    ...CASH,
    ...CARD,
    ...BANK,
    ...words("و به از بابت برای تا با کردم کردیم شد امروز دیروز را رو the for بۆ"),
  ]);
  const left = tokens.filter((t, i) => !used[i] && !skip.has(t) && !isNumberToken(t) && !(t in UNIT_WORDS));
  return left.join(" ");
}

/** Null when the sentence is not something to record (then it is a question). */
export function parseSentence(input: string, lists: SentenceLists): Sentence | null {
  if (isQuestion(input)) return null;
  const folded = foldName(input);
  const dated = takeDate(folded, lists.today);
  const tokens = tokenize(dated.text);
  const used = new Array<boolean>(tokens.length).fill(false);

  const sell = has(tokens, SELL);
  const buy = has(tokens, BUY);
  const lines = goods(tokens, lists.items, used);
  const rest = tokens.filter((_, i) => !used[i]).join(" ");
  const money = parseVoice(rest, { base: lists.base, today: lists.today }).amount?.value;
  const amount = money && money.minor !== "0" ? money : undefined;
  const party = person(tokens, lists.parties, used);

  const method = has(tokens, CARD) ? "card" : has(tokens, CASH) ? "cash" : has(tokens, BANK) ? "bank" : undefined;
  const named = lists.accounts
    .map((a) => ({ a, at: find(tokens, tokenize(foldName(a.name)), used) }))
    .filter((x) => x.at >= 0)
    .sort((x, y) => x.at - y.at)
    .map((x) => x.a);
  const ofKind = (kind: "cash" | "bank") => lists.accounts.find((a) => a.kind === kind);
  const account = named[0] ?? (method ? ofKind(method === "cash" ? "cash" : "bank") : undefined);

  const costs = has(tokens, COSTS);
  const gave = has(tokens, GAVE);
  let kind: SentenceKind;
  if (has(tokens, MOVE)) kind = "transfer";
  else if (sell) kind = "sale";
  else if (buy) kind = "purchase";
  else if (has(tokens, GOT)) kind = "receipt";
  else if (has(tokens, SPEND) || (costs && (gave || amount))) kind = "expense";
  else if (gave) kind = party ? "payment" : "expense";
  else if (lines.length > 0) kind = "sale";
  else return null;
  if (!amount && lines.length === 0 && !party) return null;

  const out: Sentence = { kind, lines: kind === "sale" || kind === "purchase" ? lines : [] };
  if (amount) out.amount = amount;
  if (EACH.test(folded)) out.each = true;
  if (dated.date) out.date = dated.date.value;
  if (party && kind !== "transfer" && kind !== "expense") out.party = party;
  if (method) out.method = method;
  if (kind === "transfer") {
    // «از صندوق به بانک»: the account named after «از» is the source.
    const word = (i: number) =>
      CASH.includes(tokens[i] ?? "") ? "cash" : BANK.includes(tokens[i] ?? "") ? "bank" : null;
    const after = (mark: string) => {
      const i = tokens.indexOf(mark);
      if (i < 0) return undefined;
      const side = word(i + 1);
      return named.find((a) => tokens[i + 1] === tokenize(foldName(a.name))[0]) ?? (side ? ofKind(side) : undefined);
    };
    out.account = after("از") ?? named[0] ?? ofKind("cash");
    out.toAccount = after("به") ?? named.find((a) => a.id !== out.account?.id) ?? ofKind("bank");
  } else if (account) out.account = account;
  if (kind === "expense") out.reason = reasonOf(tokens, used);
  return out;
}
