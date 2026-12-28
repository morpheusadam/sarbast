//! The `sb_assist` tools as pure JSON-in/JSON-out functions over a snapshot. The plugin loads the
//! snapshot from the database and calls these.

use crate::date::Date;
use crate::norm::{display, fold};
use crate::parse::{Config, parse};
use crate::resolve::*;
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    sync::{Arc, Mutex},
};

pub fn ok(data: Value, hint: &str) -> Value {
    json!({"ok": true, "data": data, "hint": hint})
}
pub fn err(code: &str, message: &str, expected: Value, example: Value) -> Value {
    json!({"ok": false, "code": code, "message": message, "expected": expected, "example": example})
}

pub struct Nlu {
    pub cfg: Config,
    allow: Arc<Mutex<HashSet<String>>>,
}

fn collect_ids(v: &Value, out: &mut Vec<String>) {
    match v {
        Value::Object(m) => {
            for (k, x) in m {
                if matches!(k.as_str(), "party_id" | "item_id" | "account_id") {
                    if let Some(s) = x.as_str() {
                        out.push(s.to_string());
                    }
                }
                collect_ids(x, out);
            }
        }
        Value::Array(a) => a.iter().for_each(|x| collect_ids(x, out)),
        _ => {}
    }
}

fn str_in(input: &Value, key: &str, min: usize, max: usize) -> Result<String, Value> {
    match input.get(key).and_then(Value::as_str) {
        Some(s) if s.trim().chars().count() >= min && s.chars().count() <= max => {
            Ok(s.trim().to_string())
        }
        _ => Err(err(
            "invalid_input",
            &format!("`{key}` must be text of {min}-{max} characters"),
            json!({key: format!("string {min}-{max}")}),
            json!({key: "Ali"}),
        )),
    }
}
fn limit_in(input: &Value, def: usize, max: usize) -> Result<usize, Value> {
    match input.get("limit") {
        None | Some(Value::Null) => Ok(def),
        Some(v) => match v.as_u64() {
            Some(n) if n >= 1 && n as usize <= max => Ok(n as usize),
            _ => Err(err(
                "invalid_input",
                "`limit` out of range",
                json!({"limit": format!("1-{max}")}),
                json!({"limit": def}),
            )),
        },
    }
}

impl Nlu {
    /// The same tools (and allow-list) on another day.
    pub fn on_day(&self, today: Date) -> Nlu {
        Nlu {
            cfg: Config { today, ..self.cfg },
            allow: self.allow.clone(),
        }
    }

    pub fn new(cfg: Config) -> Nlu {
        Nlu {
            cfg,
            allow: Arc::new(Mutex::new(HashSet::new())),
        }
    }
    fn remember(&self, v: &Value) {
        let mut ids = Vec::new();
        collect_ids(v, &mut ids);
        if let Ok(mut a) = self.allow.lock() {
            a.extend(ids);
        }
    }
    /// Err(envelope) when `id` was not returned by a find/parse call in this session.
    pub fn check_id(&self, id: &str, find_tool: &str) -> Result<(), Value> {
        let known = self.allow.lock().map(|a| a.contains(id)).unwrap_or(false);
        if known {
            Ok(())
        } else {
            Err(err(
                "unknown_id",
                &format!("id `{id}` was not returned by {find_tool} in this session"),
                json!({"call": find_tool}),
                json!({"query": "name"}),
            ))
        }
    }

    pub fn text_parse(&self, snap: &Snapshot, input: &Value) -> Value {
        let text = match str_in(input, "text", 1, 600) {
            Ok(t) => t,
            Err(e) => return e,
        };
        let out = parse(
            &self.cfg,
            snap,
            &text,
            input.get("locale_hint").and_then(Value::as_str),
            input.get("kind_hint").and_then(Value::as_str),
        );
        self.remember(&out);
        ok(
            out,
            "Show the draft to the user; nothing is posted until they confirm.",
        )
    }

    pub fn party_find(&self, snap: &Snapshot, input: &Value) -> Value {
        let q = match str_in(input, "query", 1, 80) {
            Ok(t) => t,
            Err(e) => return e,
        };
        let limit = match limit_in(input, 5, 10) {
            Ok(l) => l,
            Err(e) => return e,
        };
        let want = input.get("kind").and_then(Value::as_str).unwrap_or("any");
        if !["customer", "supplier", "any"].contains(&want) {
            return err(
                "invalid_input",
                "`kind` must be customer, supplier or any",
                json!({"kind": "customer|supplier|any"}),
                json!({"kind": "any"}),
            );
        }
        let r: Vec<(f64, Party)> = rank_parties(snap, &fold(&display(&q)))
            .into_iter()
            .filter(|(_, p)| want == "any" || p.kind == want || p.kind == "both")
            .take(limit)
            .collect();
        let scores: Vec<f64> = r.iter().map(|x| x.0).collect();
        let data = json!({
            "matches": r.iter().map(|(s, p)| json!({"party_id": p.id, "name": p.name, "kind": p.kind, "phone_tail": p.phone_tail, "score": (s * 100.0).round() / 100.0, "balance_minor": p.balance_minor.to_string()})).collect::<Vec<_>>(),
            "ambiguous": !r.is_empty() && !pickable(&scores),
        });
        self.remember(&data);
        ok(
            data,
            "Use party_id only if ambiguous is false; otherwise ask the user which one.",
        )
    }

    pub fn item_find(&self, snap: &Snapshot, input: &Value) -> Value {
        let q = match str_in(input, "query", 1, 80) {
            Ok(t) => t,
            Err(e) => return e,
        };
        let limit = match limit_in(input, 5, 10) {
            Ok(l) => l,
            Err(e) => return e,
        };
        let r: Vec<(f64, Item)> = rank_items(snap, &fold(&display(&q)))
            .into_iter()
            .take(limit)
            .collect();
        let scores: Vec<f64> = r.iter().map(|x| x.0).collect();
        let data = json!({
            "matches": r.iter().map(|(s, i)| json!({"item_id": i.id, "name": i.name, "code": i.code, "unit": i.unit, "sale_price_minor": i.sale_price_minor.to_string(), "score": (s * 100.0).round() / 100.0})).collect::<Vec<_>>(),
            "ambiguous": !r.is_empty() && !pickable(&scores),
        });
        self.remember(&data);
        ok(data, "Use item_id only if ambiguous is false.")
    }

    pub fn account_find(&self, snap: &Snapshot, input: &Value) -> Value {
        let q = match str_in(input, "query", 1, 80) {
            Ok(t) => t,
            Err(e) => return e,
        };
        let want = input.get("type").and_then(Value::as_str).unwrap_or("any");
        if !["cash", "bank", "expense", "any"].contains(&want) {
            return err(
                "invalid_input",
                "`type` must be cash, bank, expense or any",
                json!({"type": "cash|bank|expense|any"}),
                json!({"type": "cash"}),
            );
        }
        let r: Vec<(f64, Account)> = rank_accounts(snap, &fold(&display(&q)))
            .into_iter()
            .filter(|(_, a)| want == "any" || a.kind == want)
            .take(5)
            .collect();
        let scores: Vec<f64> = r.iter().map(|x| x.0).collect();
        let data = json!({
            "matches": r.iter().map(|(_, a)| json!({"account_id": a.id, "name": a.name, "type": a.kind})).collect::<Vec<_>>(),
            "ambiguous": !r.is_empty() && !pickable(&scores),
        });
        self.remember(&data);
        ok(data, "Use account_id only if ambiguous is false.")
    }

    pub fn balance_get(&self, snap: &Snapshot, input: &Value) -> Value {
        let id = match str_in(input, "party_id", 1, 80) {
            Ok(t) => t,
            Err(e) => return e,
        };
        if let Err(e) = self.check_id(&id, "sb_assist.party.find") {
            return e;
        }
        match snap.parties.iter().find(|p| p.id == id) {
            Some(p) => ok(
                json!({"party_id": p.id, "name": p.name, "balance_minor": p.balance_minor.to_string()}),
                "Positive means the party owes us.",
            ),
            None => err(
                "not_found",
                "party not found",
                json!({"call": "sb_assist.party.find"}),
                json!({"query": "name"}),
            ),
        }
    }

    pub fn context_get(&self, locale: &str, edition: &str) -> Value {
        let t: Date = self.cfg.today;
        ok(
            json!({
                "today": t.iso(), "today_jalali": t.jalali_iso(), "locale": locale,
                "currency": {"code": "IRR", "minor_digits": 0, "display_unit": "toman"},
                "edition": edition,
                "accepted_units": ["toman", "rial", "dinar", "usd"],
                "gold_units": ["gram", "mithqal", "soot"],
                "auto_confirm": false,
                "profile": "standard",
                "limits": {"text_max": 600, "query_max": 80, "find_limit_max": 10, "report_limit_max": 50},
            }),
            "Amounts are integer strings in minor units.",
        )
    }
}

const REPORTS: [&str; 11] = [
    "sales_today",
    "sales_by_customer",
    "sales_by_item",
    "aged_receivables",
    "trial_balance",
    "profit_loss",
    "balance_sheet",
    "cash_flow",
    "daybook",
    "vat",
    "stock_low",
];

/// Validate `report.run` input. Ok = (report, trade key if one exists, from, to, party_id, limit).
pub fn report_validate(
    input: &Value,
) -> Result<
    (
        String,
        Option<&'static str>,
        Option<String>,
        Option<String>,
        Option<String>,
        usize,
    ),
    Value,
> {
    let rep = input.get("report").and_then(Value::as_str).unwrap_or("");
    if !REPORTS.contains(&rep) {
        return Err(err(
            "invalid_input",
            "unknown report",
            json!({"report": REPORTS}),
            json!({"report": "sales_today"}),
        ));
    }
    let limit = limit_in(input, 20, 50)?;
    for k in ["from", "to"] {
        if let Some(v) = input.get(k).and_then(Value::as_str) {
            if Date::parse_iso(v).is_none() {
                return Err(err(
                    "invalid_input",
                    &format!("`{k}` must be YYYY-MM-DD"),
                    json!({k: "YYYY-MM-DD"}),
                    json!({k: "2026-12-01"}),
                ));
            }
        }
    }
    let key = match rep {
        "sales_today" => Some("sales_daily"),
        "sales_by_customer" => Some("sales_by_customer"),
        "sales_by_item" => Some("sales_by_item"),
        "aged_receivables" => Some("aged_receivables"),
        "vat" => Some("vat"),
        _ => None,
    };
    let s = |k: &str| input.get(k).and_then(Value::as_str).map(String::from);
    Ok((
        rep.to_string(),
        key,
        s("from"),
        s("to"),
        s("party_id"),
        limit,
    ))
}
