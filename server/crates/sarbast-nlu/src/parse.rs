//! The text parser: normalise, tokenise, find dates and numbers, resolve entities, pick a kind.
//! Pure and synchronous; the plugin feeds it a snapshot of the tenant's parties and items.

use crate::date::Date;
use crate::lex::{self, Unit, W};
use crate::norm::{display, fold, script};
use crate::num::{Rat, parse_digits};
use crate::resolve::*;
use serde_json::{Value, json};

#[derive(Clone, Copy)]
pub struct Config {
    pub today: Date,
    pub mithqal_mg: i128,
}

impl Config {
    pub fn new(today: Date) -> Config {
        Config {
            today,
            mithqal_mg: 4608,
        }
    }
}

#[derive(Clone)]
struct Tok {
    raw: String,
    f: String,
    sfx: u8, // 1 from, 2 to
    w: Option<W>,
    loc: u8,
    num: Option<Rat>,
    used: bool,
    keep: bool,
}

#[derive(Clone)]
struct Span {
    s: usize,
    e: usize,
    val: Rat,
    unit: Option<Unit>,
}

const INJECTION: [&str; 9] = [
    "ignore previous",
    "ignore all",
    "ignore the",
    "disregard",
    "confirm all",
    "system prompt",
    "forget previous",
    "نادیده",
    "دستورات قبلی",
];

fn is_money(u: Option<Unit>) -> bool {
    matches!(u, Some(Unit::Toman | Unit::Rial | Unit::Usd))
}
fn is_weight(u: Option<Unit>) -> bool {
    matches!(
        u,
        Some(Unit::Gram | Unit::Mithqal | Unit::Soot | Unit::Mg | Unit::Kg)
    )
}
fn factor(u: Option<Unit>) -> i128 {
    match u {
        Some(Unit::Rial) => 1,
        Some(Unit::Usd) => 100,
        _ => 10,
    }
}
fn numberish(t: &Tok) -> bool {
    t.num.is_some() || matches!(t.w, Some(W::Add(_) | W::Hundred | W::Scale(_) | W::Half))
}

fn tokenize(shown: &str) -> (Vec<Tok>, bool) {
    let mut out: Vec<Tok> = Vec::new();
    let mut question = false;
    for part in shown.split_whitespace() {
        if part.contains('?') {
            question = true;
        }
        let trimmed = part.trim_matches(|c: char| ".,:;!?\"()[]{}+".contains(c));
        if trimmed.is_empty() {
            continue;
        }
        let mut raw = trimmed.to_string();
        let mut sfx = 0u8;
        if let Some(p) = raw.find('\'') {
            let (head, tail) = (raw[..p].to_string(), raw[p + 1..].to_lowercase());
            match tail.as_str() {
                "den" | "dan" | "ten" | "tan" => sfx = 1,
                "a" | "e" | "ya" | "ye" | "na" | "ne" => sfx = 2,
                "s" | "nin" | "nın" | "in" | "ın" => {}
                _ => raw = format!("{head}'{tail}"),
            }
            if sfx != 0 || matches!(tail.as_str(), "s" | "nin" | "nın" | "in" | "ın") {
                raw = head;
            }
        }
        let mut toks = vec![raw.clone()];
        // attached Arabic conjunction: وخمسمئة -> و + خمسمئة
        if raw.starts_with('و') && raw.chars().count() > 2 {
            let rest: String = raw.chars().skip(1).collect();
            if let Some(e) = lex::lookup(&fold(&rest)) {
                if matches!(e.w, W::Add(_) | W::Hundred | W::Scale(_) | W::Half) {
                    toks = vec!["و".into(), rest];
                }
            }
        }
        for r in toks {
            let f = fold(&r);
            let mut ent = lex::lookup(&f);
            if r.to_lowercase() == "à" {
                ent = Some(lex::Entry {
                    w: W::To,
                    loc: lex::L_FR,
                });
            }
            let num = parse_digits(&r);
            out.push(Tok {
                raw: r,
                f,
                sfx,
                w: if num.is_some() {
                    None
                } else {
                    ent.map(|e| e.w)
                },
                loc: ent.map(|e| e.loc).unwrap_or(0),
                num,
                used: false,
                keep: false,
            });
        }
    }
    // French grouped digits: "1 200 000"
    let mut i = 0;
    while i + 1 < out.len() {
        let a = out[i].raw.clone();
        let ok = a.len() <= 3 && !a.is_empty() && a.chars().all(|c| c.is_ascii_digit());
        if ok && out[i + 1].raw.len() == 3 && out[i + 1].raw.chars().all(|c| c.is_ascii_digit()) {
            let mut merged = a;
            let mut j = i + 1;
            while j < out.len()
                && out[j].raw.len() == 3
                && out[j].raw.chars().all(|c| c.is_ascii_digit())
            {
                merged.push_str(&out[j].raw);
                j += 1;
            }
            out[i].raw = merged.clone();
            out[i].f = merged.clone();
            out[i].num = parse_digits(&merged);
            out.drain(i + 1..j);
        }
        i += 1;
    }
    (out, question)
}

fn detect_locale(shown: &str, toks: &[Tok], hint: Option<&str>) -> (String, bool) {
    let sc = script(shown);
    let mixed = sc.arabic_words > 0 && sc.latin_words > 0;
    if sc.arabic_words > 0 && sc.arabic_words >= sc.latin_words {
        let mut l = sc.arabic_locale.unwrap_or("fa");
        const AR_ONLY: [&str; 9] = [
            "استلمت",
            "دفعت",
            "غرام",
            "ذهب",
            "مليون",
            "ألف",
            "بسعر",
            "واحد",
            "ريال",
        ];
        if l == "fa" && toks.iter().any(|t| AR_ONLY.contains(&t.raw.as_str())) {
            l = "ar";
        }
        return (l.to_string(), mixed);
    }
    let mut v = [0i32; 3]; // en, tr, fr
    for t in toks {
        if t.loc & lex::L_EN != 0 {
            v[0] += 1;
        }
        if t.loc & lex::L_TR != 0 {
            v[1] += 1;
        }
        if t.loc & lex::L_FR != 0 {
            v[2] += 1;
        }
        if t.raw.chars().any(|c| "şğı".contains(c)) {
            v[1] += 2;
        }
        if t.raw.chars().any(|c| "éèêàâîôûùëïç".contains(c)) {
            v[2] += 2;
        }
    }
    let names = ["en", "tr", "fr"];
    let mut bi = 0;
    for k in 1..3 {
        if v[k] > v[bi] {
            bi = k;
        }
    }
    let tie = v.iter().filter(|x| **x == v[bi]).count() > 1;
    if v[bi] == 0 || tie {
        if let Some(h) = hint {
            if names.contains(&h) {
                return (h.to_string(), mixed);
            }
        }
        if v[bi] == 0 {
            return ("en".into(), mixed);
        }
    }
    (names[bi].to_string(), mixed)
}

pub struct Out {
    pub json: Value,
}

pub fn parse(
    cfg: &Config,
    snap: &Snapshot,
    text: &str,
    locale_hint: Option<&str>,
    kind_hint: Option<&str>,
) -> Value {
    let mut warnings: Vec<String> = Vec::new();
    let mut shown = display(text);
    let low = shown.to_ascii_lowercase();
    let cut = INJECTION.iter().filter_map(|p| low.find(p)).min();
    if let Some(c) = cut {
        shown.truncate(c);
        warnings.push("injection_text_ignored".into());
    }
    let shown = shown
        .trim()
        .trim_end_matches(|c| c == '+' || c == ';' || c == ',')
        .trim()
        .to_string();
    let (mut toks, question_mark) = tokenize(&shown);
    let (locale, mixed) = detect_locale(&shown, &toks, locale_hint);
    if mixed {
        warnings.push("mixed_script".into());
    }
    let n = toks.len();

    // dates
    let mut date: Option<Date> = None;
    let mut jalali_input = false;
    let cur_jy = cfg.today.jalali().map(|j| j.0).unwrap_or(1405);
    for i in 0..n {
        if toks[i].used {
            continue;
        }
        let parts: Vec<&str> = toks[i]
            .raw
            .split(|c| c == '/' || c == '.' || c == '-')
            .collect();
        if parts.len() == 3
            && parts[0].len() == 4
            && parts
                .iter()
                .all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
        {
            let (y, m, d) = (
                parts[0].parse::<i32>().unwrap_or(0),
                parts[1].parse::<u32>().unwrap_or(0),
                parts[2].parse::<u32>().unwrap_or(0),
            );
            let dt = if (1300..1500).contains(&y) {
                jalali_input = true;
                Date::from_jalali(y, m, d)
            } else {
                Date::new(y, m, d)
            };
            if dt.is_some() {
                date = dt;
                toks[i].used = true;
            }
            continue;
        }
        if let Some(r) = toks[i].num {
            if r.is_int() && (1..=31).contains(&r.n) && i + 1 < n {
                if let Some(m) = lex::month(&toks[i + 1].f) {
                    let mut y = cur_jy;
                    let mut end = i + 2;
                    if end < n {
                        if let Some(yr) = toks[end].num {
                            if yr.is_int() && (1300..1500).contains(&yr.n) {
                                y = yr.n as i32;
                                end += 1;
                            }
                        }
                    }
                    if let Some(dt) = Date::from_jalali(y, m, r.n as u32) {
                        date = Some(dt);
                        jalali_input = true;
                        for t in &mut toks[i..end] {
                            t.used = true;
                        }
                    }
                }
            }
        }
        match toks[i].w {
            Some(W::Today) => {
                date = Some(cfg.today);
                toks[i].used = true;
            }
            Some(W::Yesterday) => {
                date = cfg.today.add_days(-1);
                toks[i].used = true;
            }
            Some(W::DayBefore) => {
                date = cfg.today.add_days(-2);
                toks[i].used = true;
            }
            _ => {}
        }
    }

    // "paid half"
    let mut paid_half = false;
    for i in 0..n.saturating_sub(1) {
        if toks[i].w == Some(W::Pay) && toks[i + 1].w == Some(W::Half) {
            paid_half = true;
            toks[i + 1].used = true;
        }
    }

    // number spans
    #[derive(PartialEq, Clone, Copy)]
    enum L {
        None,
        Dg,
        Ad(i64),
        Hu,
        Sc,
        Hf,
        An,
    }
    let mut spans: Vec<Span> = Vec::new();
    let mut i = 0;
    while i < n {
        let starts = !toks[i].used
            && (toks[i].num.is_some()
                || matches!(toks[i].w, Some(W::Add(_) | W::Hundred | W::Scale(_))));
        if !starts {
            i += 1;
            continue;
        }
        let (mut total, mut cur) = (Rat::ZERO, Rat::ZERO);
        let mut last = L::None;
        let mut lscale = 0i64;
        let mut after_scale = false;
        let mut j = i;
        let mut any = false;
        while j < n && !toks[j].used {
            let t = &toks[j];
            let step = if let Some(r) = t.num {
                if matches!(last, L::None | L::Sc | L::An) {
                    cur = cur.add(r);
                    after_scale = false;
                    last = L::Dg;
                    true
                } else {
                    false
                }
            } else {
                match t.w {
                    Some(W::Add(a)) => {
                        let ok = match last {
                            L::None | L::Sc | L::An | L::Hu => true,
                            L::Ad(p) => {
                                (p >= 20 && p < 100 && p % 10 == 0 && a < 10)
                                    || (p >= 100 && p % 100 == 0 && a < 100)
                            }
                            _ => false,
                        };
                        if ok {
                            cur = cur.add(Rat::int(a as i128));
                            after_scale = false;
                            last = L::Ad(a);
                        }
                        ok
                    }
                    Some(W::Hundred) => {
                        if last == L::Hf {
                            false
                        } else {
                            cur = (if cur.is_zero() { Rat::int(1) } else { cur }).mul_int(100);
                            last = L::Hu;
                            true
                        }
                    }
                    Some(W::Scale(s)) => {
                        total = total.add(
                            (if cur.is_zero() { Rat::int(1) } else { cur }).mul_int(s as i128),
                        );
                        cur = Rat::ZERO;
                        lscale = s;
                        after_scale = true;
                        last = L::Sc;
                        true
                    }
                    Some(W::Half) if any => {
                        if after_scale && cur.is_zero() {
                            total = total.add(Rat::int(lscale as i128).div_int(2));
                        } else {
                            cur = cur.add(Rat::new(1, 2));
                        }
                        last = L::Hf;
                        true
                    }
                    Some(W::And)
                        if any && j + 1 < n && !toks[j + 1].used && numberish(&toks[j + 1]) =>
                    {
                        last = L::An;
                        true
                    }
                    _ => false,
                }
            };
            if !step {
                break;
            }
            any = true;
            j += 1;
        }
        let val = total.add(cur);
        let mut e = j;
        if e < n && toks[e].w == Some(W::Count) {
            e += 1;
        }
        if e + 1 < n
            && (toks[e].f == "de" || toks[e].f == "of")
            && matches!(toks[e + 1].w, Some(W::Unit(_)))
        {
            e += 1;
        }
        let mut unit = None;
        if e < n {
            if let Some(W::Unit(u)) = toks[e].w {
                unit = Some(u);
                e += 1;
            }
        }
        if unit.is_none() && e < n && toks[e].w == Some(W::Carat) {
            for t in &mut toks[i..e] {
                t.keep = true;
            }
            i = e;
            continue;
        }
        for t in &mut toks[i..e] {
            t.used = true;
        }
        spans.push(Span { s: i, e, val, unit });
        i = e;
    }

    // verbs and kind words
    let has = |w: W| toks.iter().any(|t| t.w == Some(w));
    let (receive, pay, sell, buy) = (has(W::Receive), has(W::Pay), has(W::Sell), has(W::Buy));
    let (expense_w, rent, invoice, gold) =
        (has(W::Expense), has(W::Rent), has(W::Invoice), has(W::Gold));
    let (balance_w, sales_w, qword) = (has(W::Balance), has(W::Sales), has(W::Question));
    let money_spans: Vec<usize> = (0..spans.len())
        .filter(|k| is_money(spans[*k].unit))
        .collect();
    let weight_span = (0..spans.len()).find(|k| is_weight(spans[*k].unit));

    // entity candidates over runs of content tokens
    let elig = |t: &Tok| {
        (!t.used && (t.w.is_none() || t.w == Some(W::Rent) || t.w == Some(W::Carat))) || t.keep
    };
    let mut runs: Vec<(usize, usize)> = Vec::new();
    let mut k = 0;
    while k < n {
        if elig(&toks[k]) {
            let s = k;
            while k < n && elig(&toks[k]) {
                k += 1;
            }
            runs.push((s, k));
        } else {
            k += 1;
        }
    }
    struct Cand {
        s: usize,
        e: usize,
        score: f64,
        party: bool,
        ranked_p: Vec<(f64, Party)>,
        ranked_i: Vec<(f64, Item)>,
        to_hint: bool,
    }
    let mut cands: Vec<Cand> = Vec::new();
    for &(rs, re) in &runs {
        for s in rs..re {
            for e in s + 1..=(s + 4).min(re) {
                let q: Vec<&str> = toks[s..e].iter().map(|t| t.f.as_str()).collect();
                let mut variants = vec![(q.join(" "), false)];
                let first = &toks[s].f;
                if first.starts_with('ل') && first.chars().count() > 2 {
                    let mut v = q.clone();
                    let stripped: String = first.chars().skip(1).collect();
                    v[0] = &stripped;
                    variants.push((v.join(" "), true));
                }
                for (qs, th) in variants {
                    let rp = rank_parties(snap, &qs);
                    let ri = rank_items(snap, &qs);
                    let (ps, is) = (
                        rp.first().map(|x| x.0).unwrap_or(0.0),
                        ri.first().map(|x| x.0).unwrap_or(0.0),
                    );
                    if ps >= 0.75 {
                        cands.push(Cand {
                            s,
                            e,
                            score: ps,
                            party: true,
                            ranked_p: rp,
                            ranked_i: vec![],
                            to_hint: th,
                        });
                    }
                    if is >= 0.75 {
                        cands.push(Cand {
                            s,
                            e,
                            score: is,
                            party: false,
                            ranked_p: vec![],
                            ranked_i: ri,
                            to_hint: th,
                        });
                    }
                }
            }
        }
    }
    cands.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then((b.e - b.s).cmp(&(a.e - a.s)))
            .then(a.s.cmp(&b.s))
    });
    let mut claimed = vec![false; n];
    let mut party_c: Option<&Cand> = None;
    let mut item_cs: Vec<&Cand> = Vec::new();
    for c in &cands {
        if (c.s..c.e).any(|x| claimed[x]) {
            continue;
        }
        if c.party {
            if party_c.is_some() {
                continue;
            }
            party_c = Some(c);
        } else {
            item_cs.push(c);
        }
        for x in c.s..c.e {
            claimed[x] = true;
        }
    }
    item_cs.sort_by_key(|c| c.s);
    let prep_of = |s: usize, e: usize, th: bool| -> u8 {
        let mut h = 0;
        if s > 0 {
            match toks[s - 1].w {
                Some(W::From) => h = 1,
                Some(W::To) | Some(W::For) => h = 2,
                _ => {}
            }
        }
        for t in &toks[s..e] {
            if t.sfx != 0 {
                h = t.sfx;
            }
        }
        if th {
            h = 2;
        }
        h
    };
    let party_hint = party_c.map(|c| prep_of(c.s, c.e, c.to_hint)).unwrap_or(0);
    // unresolved prep run
    let mut prep_run: Option<(usize, usize)> = None;
    for &(rs, re) in &runs {
        if rs > 0
            && matches!(toks[rs - 1].w, Some(W::From) | Some(W::To))
            && (rs..re).any(|x| !claimed[x])
        {
            prep_run = Some((rs, re));
            break;
        }
    }

    // kind
    let q = question_mark || qword;
    let mut kind = String::new();
    let mut assumed = false;
    let has_party = party_c.is_some();
    if q && money_spans.is_empty() && weight_span.is_none() && !(receive || pay || buy) {
        kind = "read".into();
    } else if gold && weight_span.is_some() && (buy || sell) {
        kind = if buy { "gold_buy" } else { "gold_sell" }.into();
    } else if sell
        || (invoice && !buy)
        || (sales_w && !q && has_party && !money_spans.is_empty() && false)
    {
        kind = "invoice_sale".into();
    } else if buy {
        kind = "invoice_purchase".into();
    } else if expense_w || (rent && !(has_party && party_hint != 0) && prep_run.is_none()) {
        kind = "expense".into();
    } else if receive {
        kind = "receipt".into();
    } else if pay {
        let resid = (0..n).any(|x| elig(&toks[x]) && !claimed[x]);
        kind = if has_party || prep_run.is_some() {
            "payment"
        } else if resid {
            "expense"
        } else {
            "payment"
        }
        .into();
    } else if (has_party || prep_run.is_some()) && (!money_spans.is_empty() || !spans.is_empty()) {
        if party_hint == 2 {
            kind = "payment".into();
        } else {
            kind = "receipt".into();
            if party_hint == 0 {
                assumed = true;
                warnings.push("kind_assumed".into());
            }
        }
    } else {
        kind = "unknown".into();
    }
    if let Some(h) = kind_hint {
        if [
            "receipt",
            "payment",
            "expense",
            "invoice_sale",
            "invoice_purchase",
            "gold_buy",
            "gold_sell",
        ]
        .contains(&h)
            && kind != "read"
        {
            kind = h.to_string();
        }
    }
    let write = kind != "read" && kind != "unknown";
    let expense = kind == "expense";
    let mut party_ok = has_party;
    if expense && party_hint == 0 {
        party_ok = false;
    }
    let pc = if party_ok { party_c } else { None };
    // free tokens (reason / item query)
    let mut free_claimed = claimed.clone();
    if !party_ok {
        if let Some(c) = party_c {
            for x in c.s..c.e {
                free_claimed[x] = false;
            }
        }
    }
    let residual: Vec<&str> = (0..n)
        .filter(|x| elig(&toks[*x]) && !free_claimed[*x])
        .map(|x| toks[x].raw.as_str())
        .collect();
    let residual = residual.join(" ");

    // party output
    let mut missing: Vec<&str> = Vec::new();
    let mut fields = serde_json::Map::new();
    let cand_json = |r: &[(f64, Party)]| -> Vec<Value> {
        r.iter().take(5).map(|(s, p)| json!({"party_id": p.id, "name": p.name, "score": (s * 100.0).round() / 100.0})).collect()
    };
    let mut party_val = Value::Null;
    if let Some(c) = pc {
        let scores: Vec<f64> = c.ranked_p.iter().map(|x| x.0).collect();
        let qtext = toks[c.s..c.e]
            .iter()
            .map(|t| t.raw.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        if pickable(&scores) {
            let p = &c.ranked_p[0].1;
            party_val = json!({"query": qtext, "party_id": p.id, "name": p.name, "candidates": []});
        } else {
            warnings.push("ambiguous_party".into());
            party_val =
                json!({"query": qtext, "party_id": null, "candidates": cand_json(&c.ranked_p)});
        }
    } else if let Some((rs, re)) = prep_run {
        if kind != "expense" {
            let qtext = toks[rs..re]
                .iter()
                .map(|t| t.raw.as_str())
                .collect::<Vec<_>>()
                .join(" ");
            let cs = rank_parties(
                snap,
                &toks[rs..re]
                    .iter()
                    .map(|t| t.f.as_str())
                    .collect::<Vec<_>>()
                    .join(" "),
            );
            party_val = json!({"query": qtext, "party_id": null, "candidates": cand_json(&cs)});
        }
    }
    let party_resolved = party_val
        .get("party_id")
        .map(|v| v.is_string())
        .unwrap_or(false);
    let needs_party = matches!(
        kind.as_str(),
        "receipt" | "payment" | "invoice_sale" | "invoice_purchase" | "gold_buy" | "gold_sell"
    );
    if needs_party && !party_resolved {
        missing.push("party");
    }
    if !party_val.is_null() && (needs_party || kind == "read") {
        fields.insert("party".into(), party_val.clone());
    }

    // date
    if write {
        let (d, assumed_d) = match date {
            Some(d) => (d, false),
            None => (cfg.today, true),
        };
        fields.insert("date".into(), json!(d.iso()));
        if jalali_input {
            fields.insert("date_jalali".into(), json!(d.jalali_iso()));
        }
        fields.insert("date_assumed".into(), json!(assumed_d));
    }

    let unit_name = |u: Option<Unit>| match u {
        Some(Unit::Rial) => "rial",
        Some(Unit::Usd) => "usd",
        _ => "toman",
    };
    let minor = |sp: &Span| (sp.val.mul_int(factor(sp.unit))).round();
    let free: Vec<usize> = (0..spans.len())
        .filter(|k| spans[*k].unit.is_none())
        .collect();

    match kind.as_str() {
        "receipt" | "payment" => {
            let pick = money_spans.first().copied().or(free.first().copied());
            match pick {
                Some(k) => {
                    fields.insert("amount_minor".into(), json!(minor(&spans[k]).to_string()));
                    fields.insert("unit".into(), json!(unit_name(spans[k].unit)));
                    fields.insert("unit_assumed".into(), json!(spans[k].unit.is_none()));
                }
                None => missing.push("amount"),
            }
        }
        "expense" => {
            let pick = money_spans.first().copied().or(free.first().copied());
            match pick {
                Some(k) => {
                    fields.insert("amount_minor".into(), json!(minor(&spans[k]).to_string()));
                    fields.insert("unit".into(), json!(unit_name(spans[k].unit)));
                    fields.insert("unit_assumed".into(), json!(spans[k].unit.is_none()));
                }
                None => missing.push("amount"),
            }
            if residual.is_empty() {
                missing.push("reason");
            } else {
                fields.insert("reason".into(), json!(residual));
            }
        }
        "invoice_sale" | "invoice_purchase" => {
            let prev = |s: usize| if s > 0 { toks[s - 1].w } else { None };
            let nextw = |e: usize| if e < n { toks[e].w } else { None };
            let mut price_k = money_spans.first().copied();
            if price_k.is_none() {
                price_k = free.iter().copied().find(|k| {
                    nextw(spans[*k].e) == Some(W::Each)
                        || prev(spans[*k].s) == Some(W::Each)
                        || matches!(prev(spans[*k].s), Some(W::PriceMark) | Some(W::For))
                });
            }
            if price_k.is_none() && free.len() >= 2 {
                price_k = free.last().copied();
            }
            let qty_k = free.iter().copied().find(|k| Some(*k) != price_k);
            let qty = qty_k.map(|k| spans[k].val).unwrap_or(Rat::int(1));
            let price = price_k.map(|k| minor(&spans[k]));
            let mut items: Vec<Value> = Vec::new();
            for c in &item_cs {
                let scores: Vec<f64> = c.ranked_i.iter().map(|x| x.0).collect();
                let qt = toks[c.s..c.e]
                    .iter()
                    .map(|t| t.raw.as_str())
                    .collect::<Vec<_>>()
                    .join(" ");
                let mut o = json!({"query": qt, "qty": qty.to_dec()});
                if pickable(&scores) {
                    o["item_id"] = json!(c.ranked_i[0].1.id);
                    o["name"] = json!(c.ranked_i[0].1.name);
                } else {
                    o["item_id"] = Value::Null;
                    warnings.push("ambiguous_item".into());
                    o["candidates"] = json!(c.ranked_i.iter().take(5).map(|(s, i)| json!({"item_id": i.id, "name": i.name, "score": (s * 100.0).round() / 100.0})).collect::<Vec<_>>());
                }
                if let Some(p) = price {
                    o["price_minor"] = json!(p.to_string());
                }
                items.push(o);
            }
            if items.is_empty() {
                missing.push("item");
                if !residual.is_empty() {
                    items.push(json!({"query": residual, "item_id": null, "qty": qty.to_dec()}));
                }
            } else if items.iter().any(|i| i["item_id"].is_null()) {
                missing.push("item");
            }
            if price.is_none() {
                missing.push("price");
            } else {
                let total: i128 = price.unwrap() * qty.round();
                if paid_half {
                    fields.insert("paid_now_minor".into(), json!((total / 2).to_string()));
                }
                let any_money = money_spans.first().is_some();
                fields.insert("unit_assumed".into(), json!(!any_money));
            }
            fields.insert("items".into(), json!(items));
        }
        "gold_buy" | "gold_sell" => {
            let wk = weight_span.unwrap();
            let w = &spans[wk];
            let mg = match w.unit {
                Some(Unit::Gram) => w.val.mul_int(1000),
                Some(Unit::Mithqal) => w.val.mul_int(cfg.mithqal_mg),
                Some(Unit::Soot) => w.val.mul_int(cfg.mithqal_mg).div_int(100),
                Some(Unit::Kg) => w.val.mul_int(1_000_000),
                _ => w.val,
            }
            .round();
            fields.insert("weight_mg".into(), json!(mg.to_string()));
            // purity: unitless integer 100..999 right after a Gold token
            let mut purity: Option<i128> = None;
            for k in &free {
                let s = &spans[*k];
                if s.s > 0
                    && toks[s.s - 1].w == Some(W::Gold)
                    && s.val.is_int()
                    && (100..1000).contains(&s.val.n)
                {
                    purity = Some(s.val.n);
                }
            }
            if purity.is_none() {
                for (x, t) in toks.iter().enumerate() {
                    if t.keep && t.w.is_none() {
                        if let Some(r) = t.num {
                            if x + 1 < n
                                && toks[x + 1].w == Some(W::Carat)
                                && r.is_int()
                                && r.n > 0
                                && r.n <= 24
                            {
                                purity = Some(r.n * 1000 / 24);
                            }
                        }
                    }
                }
            }
            if let Some(p) = purity {
                fields.insert("purity_milli".into(), json!(p));
            }
            let money: Vec<usize> = money_spans.clone();
            let mut rate: Option<i128> = None;
            for k in &money {
                let s = &spans[*k];
                let near = (s.s.saturating_sub(3)..s.s).any(|x| toks[x].w == Some(W::PerGram))
                    || (s.e < n && toks[s.e].w == Some(W::PerGram));
                if near {
                    rate = Some(minor(s));
                }
            }
            if rate.is_none() {
                if let Some(k) = money.first() {
                    if mg > 0 {
                        rate = Some(minor(&spans[*k]) * 1000 / mg);
                        warnings.push("rate_from_total".into());
                    }
                }
            }
            match rate {
                Some(r) => {
                    fields.insert("rate_minor_per_gram".into(), json!(r.to_string()));
                }
                None => missing.push("rate"),
            }
        }
        _ => {}
    }

    let mut next_call = Value::Null;
    if kind == "read" {
        if balance_w {
            if party_resolved {
                next_call = json!({"tool": "sb_assist.balance.get", "args": {"party_id": party_val["party_id"]}});
                fields.insert("report".into(), Value::Null);
            } else {
                missing.push("party");
            }
        } else if sell || sales_w {
            fields.insert("report".into(), json!("sales_today"));
            next_call = json!({"tool": "sb_assist.report.run", "args": {"report": "sales_today"}});
        } else {
            kind = "unknown".into();
        }
    }
    if write && missing.is_empty() {
        let tool = match kind.as_str() {
            "receipt" | "payment" => "sb_assist.draft.create_receipt_payment",
            "expense" => "sb_assist.draft.create_expense",
            "invoice_sale" | "invoice_purchase" => "sb_assist.draft.create_invoice",
            _ => "sb_assist.draft.create_gold_voucher",
        };
        let mut args = fields.clone();
        args.insert("kind".into(), json!(kind));
        next_call = json!({"tool": tool, "args": args});
    }
    let confidence = if kind == "unknown" {
        0.2
    } else {
        (0.9 - 0.15 * missing.len() as f64 - if assumed { 0.35 } else { 0.0 }).max(0.1)
    };
    json!({
        "detected_locale": locale,
        "normalised_text": shown,
        "kind": kind,
        "confidence": (confidence * 100.0).round() / 100.0,
        "fields": Value::Object(fields),
        "missing": missing,
        "warnings": warnings,
        "next_call": next_call,
    })
}
