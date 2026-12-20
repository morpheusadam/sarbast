//! Multilingual lexicon (fa, en, ar, ckb, tr, fr). Keys are passed through `fold` so spelling
//! variants (Persian, Arabic and Kurdish letters, Latin diacritics) share one entry.

use crate::norm::fold;
use std::{collections::HashMap, sync::OnceLock};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Unit {
    Toman,
    Rial,
    Usd,
    Gram,
    Mithqal,
    Soot,
    Mg,
    Kg,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum W {
    Add(i64),
    Hundred,
    Scale(i64),
    Half,
    And,
    Count,
    Unit(Unit),
    Carat,
    Gold,
    PerGram,
    Each,
    PriceMark,
    Receive,
    Pay,
    Sell,
    Buy,
    Expense,
    Rent,
    Invoice,
    Balance,
    Sales,
    Question,
    From,
    To,
    For,
    Today,
    Yesterday,
    DayBefore,
    DayWord,
    Ago,
    NoOne,
    Strip,
}

pub const L_EN: u8 = 1;
pub const L_FA: u8 = 2;
pub const L_AR: u8 = 4;
pub const L_CKB: u8 = 8;
pub const L_TR: u8 = 16;
pub const L_FR: u8 = 32;

#[derive(Clone, Copy)]
pub struct Entry {
    pub w: W,
    pub loc: u8,
}

pub fn lookup(f: &str) -> Option<Entry> {
    table().get(f).copied()
}

/// Jalali month number for a folded month name.
pub fn month(f: &str) -> Option<u32> {
    const M: [(&str, u32); 24] = [
        ("فروردین", 1),
        ("farvardin", 1),
        ("اردیبهشت", 2),
        ("ordibehesht", 2),
        ("خرداد", 3),
        ("khordad", 3),
        ("تیر", 4),
        ("tir", 4),
        ("مرداد", 5),
        ("mordad", 5),
        ("شهریور", 6),
        ("shahrivar", 6),
        ("مهر", 7),
        ("mehr", 7),
        ("آبان", 8),
        ("aban", 8),
        ("آذر", 9),
        ("azar", 9),
        ("دی", 10),
        ("dey", 10),
        ("بهمن", 11),
        ("bahman", 11),
        ("اسفند", 12),
        ("esfand", 12),
    ];
    M.iter().find(|(k, _)| fold(k) == f).map(|(_, v)| *v)
}

fn table() -> &'static HashMap<String, Entry> {
    static T: OnceLock<HashMap<String, Entry>> = OnceLock::new();
    T.get_or_init(build)
}

fn build() -> HashMap<String, Entry> {
    let mut m: HashMap<String, Entry> = HashMap::new();
    let mut put = |loc: u8, w: W, words: &[&str]| {
        for x in words {
            m.entry(fold(x)).or_insert(Entry { w, loc });
        }
    };
    let mut nums = |loc: u8, list: &[(&str, i64)]| {
        for (x, v) in list {
            put(loc, W::Add(*v), &[x]);
        }
    };
    nums(
        L_FA,
        &[
            ("یک", 1),
            ("دو", 2),
            ("سه", 3),
            ("چهار", 4),
            ("پنج", 5),
            ("شش", 6),
            ("هفت", 7),
            ("هشت", 8),
            ("نه", 9),
            ("ده", 10),
            ("یازده", 11),
            ("دوازده", 12),
            ("سیزده", 13),
            ("چهارده", 14),
            ("پانزده", 15),
            ("شانزده", 16),
            ("هفده", 17),
            ("هجده", 18),
            ("نوزده", 19),
            ("بیست", 20),
            ("سی", 30),
            ("چهل", 40),
            ("پنجاه", 50),
            ("شصت", 60),
            ("هفتاد", 70),
            ("هشتاد", 80),
            ("نود", 90),
            ("صد", 100),
            ("دویست", 200),
            ("سیصد", 300),
            ("چهارصد", 400),
            ("پانصد", 500),
            ("ششصد", 600),
            ("هفتصد", 700),
            ("هشتصد", 800),
            ("نهصد", 900),
        ],
    );
    nums(
        L_AR,
        &[
            ("واحد", 1),
            ("اثنان", 2),
            ("ثلاثة", 3),
            ("أربعة", 4),
            ("خمسة", 5),
            ("ستة", 6),
            ("سبعة", 7),
            ("ثمانية", 8),
            ("تسعة", 9),
            ("عشرة", 10),
            ("عشرين", 20),
            ("ثلاثين", 30),
            ("أربعين", 40),
            ("خمسين", 50),
            ("مئتان", 200),
            ("مئتين", 200),
            ("مائتان", 200),
            ("ثلاثمئة", 300),
            ("ثلاثمائة", 300),
            ("أربعمئة", 400),
            ("أربعمائة", 400),
            ("خمسمئة", 500),
            ("خمسمائة", 500),
            ("ستمئة", 600),
            ("ستمائة", 600),
            ("سبعمئة", 700),
            ("سبعمائة", 700),
            ("ثمانمئة", 800),
            ("ثمانمائة", 800),
            ("تسعمئة", 900),
            ("تسعمائة", 900),
        ],
    );
    nums(
        L_CKB,
        &[("دوو", 2), ("چوار", 4), ("پێنج", 5), ("حەوت", 7), ("نۆ", 9)],
    );
    nums(
        L_EN,
        &[
            ("one", 1),
            ("two", 2),
            ("three", 3),
            ("four", 4),
            ("five", 5),
            ("six", 6),
            ("seven", 7),
            ("eight", 8),
            ("nine", 9),
            ("ten", 10),
            ("eleven", 11),
            ("twelve", 12),
            ("thirteen", 13),
            ("fourteen", 14),
            ("fifteen", 15),
            ("sixteen", 16),
            ("seventeen", 17),
            ("eighteen", 18),
            ("nineteen", 19),
            ("twenty", 20),
            ("thirty", 30),
            ("forty", 40),
            ("fifty", 50),
            ("sixty", 60),
            ("seventy", 70),
            ("eighty", 80),
            ("ninety", 90),
        ],
    );
    nums(
        L_TR,
        &[
            ("bir", 1),
            ("iki", 2),
            ("üç", 3),
            ("dört", 4),
            ("beş", 5),
            ("altı", 6),
            ("yedi", 7),
            ("sekiz", 8),
            ("dokuz", 9),
            ("yirmi", 20),
            ("otuz", 30),
            ("kırk", 40),
            ("elli", 50),
            ("altmış", 60),
            ("yetmiş", 70),
            ("seksen", 80),
            ("doksan", 90),
        ],
    );
    nums(
        L_FR,
        &[
            ("un", 1),
            ("une", 1),
            ("deux", 2),
            ("trois", 3),
            ("quatre", 4),
            ("cinq", 5),
            ("sept", 7),
            ("huit", 8),
            ("neuf", 9),
            ("dix", 10),
            ("onze", 11),
            ("douze", 12),
            ("treize", 13),
            ("quatorze", 14),
            ("quinze", 15),
            ("seize", 16),
            ("vingt", 20),
            ("trente", 30),
            ("quarante", 40),
            ("cinquante", 50),
            ("soixante", 60),
        ],
    );
    put(0, W::Hundred, &["مئة", "مائة", "hundred", "yüz", "cent"]);
    let k = 1000;
    let mil = 1_000_000;
    let bil = 1_000_000_000;
    put(L_FA, W::Scale(k), &["هزار", "هزارێک"]);
    put(L_AR, W::Scale(k), &["ألف", "آلاف", "الاف"]);
    put(L_EN, W::Scale(k), &["thousand"]);
    put(L_TR, W::Scale(k), &["bin"]);
    put(L_FR, W::Scale(k), &["mille"]);
    put(L_FA, W::Scale(mil), &["میلیون", "ملیون", "ملیونیک"]);
    put(L_AR, W::Scale(mil), &["مليون", "ملايين"]);
    put(L_EN, W::Scale(mil), &["million"]);
    put(L_TR, W::Scale(mil), &["milyon"]);
    put(L_FR, W::Scale(mil), &["millions"]);
    put(
        0,
        W::Scale(bil),
        &["میلیارد", "مليار", "billion", "milyar", "milliard"],
    );
    put(
        0,
        W::Half,
        &[
            "نیم", "نیو", "نیوە", "نصف", "half", "yarım", "demi", "demie",
        ],
    );
    put(L_FA, W::And, &["و"]);
    put(L_EN, W::And, &["and"]);
    put(L_FR, W::And, &["et"]);
    put(L_FA, W::Count, &["تا"]);
    // units
    put(
        0,
        W::Unit(Unit::Toman),
        &["تومان", "تومن", "تمەن", "toman", "tomans"],
    );
    put(0, W::Unit(Unit::Rial), &["ریال", "rial", "rials"]);
    put(
        0,
        W::Unit(Unit::Usd),
        &["دلار", "دولار", "dollar", "dollars", "usd", "$"],
    );
    put(
        0,
        W::Unit(Unit::Gram),
        &["گرم", "غرام", "gram", "grams", "gr", "gramme", "grammes"],
    );
    put(
        0,
        W::Unit(Unit::Mithqal),
        &["مثقال", "mithqal", "miskal", "mesghal"],
    );
    put(0, W::Unit(Unit::Soot), &["سوت", "soot"]);
    put(0, W::Unit(Unit::Mg), &["mg"]);
    put(0, W::Unit(Unit::Kg), &["کیلو", "کیلوگرم", "kg", "kilo"]);
    put(
        0,
        W::Carat,
        &["عیار", "عەیار", "carat", "carats", "قیراط", "ayar", "karat"],
    );
    put(0, W::Gold, &["طلا", "طلای", "ذهب", "gold", "altın"]);
    put(0, W::PerGram, &["گرمی"]);
    put(
        0,
        W::Each,
        &[
            "هرکدوم",
            "هرکدام",
            "هریک",
            "هریکه",
            "هەریەکە",
            "للکیس",
            "each",
            "tanesi",
            "piece",
            "pièce",
        ],
    );
    put(L_AR, W::PriceMark, &["بسعر", "قیمت"]);
    put(L_EN, W::PriceMark, &["at", "@", "price"]);
    // verbs and kinds
    put(
        0,
        W::Receive,
        &[
            "گرفتم",
            "گرفت",
            "دریافت",
            "received",
            "receive",
            "got",
            "استلمت",
            "وەرمگرت",
            "aldım",
            "reçu",
        ],
    );
    put(
        0,
        W::Pay,
        &[
            "دادم",
            "داد",
            "پرداخت",
            "paid",
            "pay",
            "دفعت",
            "دام",
            "ödedim",
            "payé",
            "payer",
        ],
    );
    put(
        0,
        W::Sell,
        &[
            "فروختم",
            "فروخت",
            "فروش",
            "فرۆشتنی",
            "فرۆشتم",
            "sell",
            "sold",
            "sale",
            "بعت",
            "sattım",
            "vendu",
            "vendre",
        ],
    );
    put(
        0,
        W::Buy,
        &[
            "خریدم",
            "خرید",
            "buy",
            "bought",
            "اشتريت",
            "acheté",
            "purchase",
        ],
    );
    put(
        0,
        W::Expense,
        &[
            "هزینه",
            "خەرجی",
            "expense",
            "expenses",
            "مصروف",
            "gider",
            "dépense",
        ],
    );
    put(0, W::Rent, &["کرایه", "اجاره", "rent", "loyer", "kira"]);
    put(
        0,
        W::Invoice,
        &["فاکتور", "invoice", "facture", "fatura", "فاتورة"],
    );
    put(
        0,
        W::Balance,
        &["موجودی", "رصید", "balance", "bakiye", "solde"],
    );
    put(0, W::Sales, &["sales", "satışlar", "ventes", "مبيعات"]);
    put(
        0,
        W::Question,
        &[
            "چقدر",
            "چقدره",
            "چنده",
            "چند",
            "چەند",
            "كم",
            "what",
            "how",
            "kadar",
            "combien",
        ],
    );
    // prepositions
    put(0, W::From, &["از", "من", "from", "de", "لە", "ل"]);
    put(0, W::To, &["به", "بە", "ب", "to"]);
    put(0, W::For, &["برای", "for", "pour", "için"]);
    // dates
    put(
        0,
        W::Today,
        &[
            "امروز",
            "today",
            "اليوم",
            "ئەمڕۆ",
            "bugün",
            "bugünkü",
            "aujourd'hui",
        ],
    );
    put(
        0,
        W::Yesterday,
        &["دیروز", "yesterday", "أمس", "دوێنێ", "dün", "hier"],
    );
    put(0, W::DayBefore, &["پریروز"]);
    put(
        0,
        W::DayWord,
        &["روز", "day", "days", "gün", "jour", "jours", "يوم"],
    );
    put(0, W::Ago, &["پیش", "ago", "önce"]);
    put(
        0,
        W::NoOne,
        &["someone", "somebody", "کسی", "یکی", "birisi"],
    );
    put(
        0,
        W::Strip,
        &[
            "bill", "now", "record", "ثبت", "کردم", "کن", "please", "لطفا", "i", "the", "a", "an",
            "lütfen",
        ],
    );
    drop(put);
    m
}
