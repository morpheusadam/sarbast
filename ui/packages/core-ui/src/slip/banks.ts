// Iranian bank catalogue for slip reading. UNVERIFIED: names and BIN prefixes are
// from public knowledge and have not been checked against the central bank list.
export type BankEntry = {
  code: string;
  fa: string;
  en: string;
  /** Regex sources (matched on normalised text, case-insensitive). */
  keys: string[];
  /** First six digits of cards issued by the bank. */
  bins: string[];
};

export const BANKS: BankEntry[] = [
  { code: "melli", fa: "ملی", en: "Melli", keys: ["بانک\\s*ملی", "\\bmelli\\b"], bins: ["603799"] },
  { code: "sepah", fa: "سپه", en: "Sepah", keys: ["بانک\\s*سپه", "\\bsepah\\b"], bins: ["589210"] },
  { code: "tejarat", fa: "تجارت", en: "Tejarat", keys: ["بانک\\s*تجارت", "\\btejarat\\b"], bins: ["627353", "585983"] },
  { code: "saderat", fa: "صادرات", en: "Saderat", keys: ["بانک\\s*صادرات", "\\bsaderat\\b"], bins: ["603769"] },
  { code: "mellat", fa: "ملت", en: "Mellat", keys: ["بانک\\s*ملت", "\\bmellat\\b"], bins: ["610433", "991975"] },
  { code: "refah", fa: "رفاه", en: "Refah", keys: ["بانک\\s*رفاه", "\\brefah\\b"], bins: ["589463"] },
  {
    code: "keshavarzi",
    fa: "کشاورزی",
    en: "Keshavarzi",
    keys: ["بانک\\s*کشاورزی", "\\bkeshavarzi\\b"],
    bins: ["603770", "639217"],
  },
  { code: "maskan", fa: "مسکن", en: "Maskan", keys: ["بانک\\s*مسکن", "\\bmaskan\\b"], bins: ["628023"] },
  {
    code: "parsian",
    fa: "پارسیان",
    en: "Parsian",
    keys: ["بانک\\s*پارسیان", "\\bparsian\\b"],
    bins: ["622106", "639194"],
  },
  {
    code: "pasargad",
    fa: "پاسارگاد",
    en: "Pasargad",
    keys: ["بانک\\s*پاسارگاد", "\\bpasargad\\b"],
    bins: ["502229", "639347"],
  },
  { code: "saman", fa: "سامان", en: "Saman", keys: ["بانک\\s*سامان", "\\bsaman\\b"], bins: ["621986"] },
  { code: "sina", fa: "سینا", en: "Sina", keys: ["بانک\\s*سینا", "\\bsina\\s*bank\\b"], bins: ["639346"] },
  {
    code: "day",
    fa: "دی",
    en: "Day",
    keys: ["بانک\\s*دی(?![\\u0600-\\u06FF])", "\\bday\\s*bank\\b"],
    bins: ["502938"],
  },
  { code: "ansar", fa: "انصار", en: "Ansar", keys: ["بانک\\s*انصار", "\\bansar\\b"], bins: ["627381"] },
  {
    code: "shahr",
    fa: "شهر",
    en: "Shahr",
    keys: ["بانک\\s*شهر(?![\\u0600-\\u06FF])", "\\bshahr\\s*bank\\b"],
    bins: ["502806", "504706"],
  },
  { code: "ayandeh", fa: "آینده", en: "Ayandeh", keys: ["بانک\\s*آینده", "\\bayandeh\\b"], bins: ["636214"] },
  {
    code: "eghtesad-novin",
    fa: "اقتصاد نوین",
    en: "Eghtesad Novin",
    keys: ["اقتصاد\\s*نوین", "\\beghtesad\\s*novin\\b"],
    bins: ["627412"],
  },
  {
    code: "karafarin",
    fa: "کارآفرین",
    en: "Karafarin",
    keys: ["کار\\s*آفرین", "\\bkarafarin\\b"],
    bins: ["627488", "502910"],
  },
  {
    code: "gardeshgari",
    fa: "گردشگری",
    en: "Gardeshgari",
    keys: ["بانک\\s*گردشگری", "\\bgardeshgari\\b"],
    bins: ["505416"],
  },
  { code: "post-bank", fa: "پست بانک", en: "Post Bank", keys: ["پست\\s*بانک", "\\bpost\\s*bank\\b"], bins: ["627760"] },
  { code: "sarmayeh", fa: "سرمایه", en: "Sarmayeh", keys: ["بانک\\s*سرمایه", "\\bsarmayeh\\b"], bins: ["639607"] },
  {
    code: "iran-zamin",
    fa: "ایران زمین",
    en: "Iran Zamin",
    keys: ["ایران\\s*زمین", "\\biran\\s*zamin\\b"],
    bins: ["505785"],
  },
  { code: "sanat-madan", fa: "صنعت و معدن", en: "Industry and Mine", keys: ["صنعت\\s*و\\s*معدن"], bins: ["627961"] },
  {
    code: "tose-saderat",
    fa: "توسعه صادرات",
    en: "Export Development",
    keys: ["توسعه\\s*صادرات"],
    bins: ["627648", "207177"],
  },
  { code: "tose-taavon", fa: "توسعه تعاون", en: "Cooperative Development", keys: ["توسعه\\s*تعاون"], bins: ["502908"] },
  { code: "ghavamin", fa: "قوامین", en: "Ghavamin", keys: ["قوامین", "\\bghavamin\\b"], bins: ["639599"] },
  { code: "hekmat", fa: "حکمت ایرانیان", en: "Hekmat Iranian", keys: ["حکمت\\s*ایرانیان"], bins: ["636949"] },
  {
    code: "mehr-iran",
    fa: "مهر ایران",
    en: "Mehr Iran",
    keys: ["مهر\\s*ایران", "قرض\\s*الحسنه\\s*مهر"],
    bins: ["606373"],
  },
  { code: "resalat", fa: "رسالت", en: "Resalat", keys: ["قرض\\s*الحسنه\\s*رسالت", "\\bresalat\\b"], bins: ["504172"] },
];

export const BANK_BY_CODE: Record<string, BankEntry> = Object.fromEntries(BANKS.map((b) => [b.code, b]));
