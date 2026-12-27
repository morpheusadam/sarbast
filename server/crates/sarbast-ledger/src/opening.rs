//! The opening document (`sb_ledger.opening.post`): what the business starts with (cash and bank
//! balances, what parties owe or are owed), posted as one entry against the opening balance
//! (equity) account. The same document records a later capital increase or withdrawal (`kind`).

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use rust_decimal::Decimal;
use sarbast_posting::fx;
use sarbast_posting::{AccountRef, Code, EntryDraft, LineDraft, keys, post_numbered, st};
use sotun_types::FieldError;

use crate::util;

/// Source kind of opening documents; with the client's idempotency key it makes the replay key.
pub const SOURCE_KIND: &str = "ledger.opening";

/// Most lines one document takes.
const MAX_LINES: usize = 200;

/// The base value of a foreign line, frozen at posting. In order: `base_minor` typed by the user, a
/// manual `rate`, the company rate table on the document date. No rate at all is
/// `money.rate_missing` on the `base_minor` field (FX-6): the user is asked for the value instead of
/// the line being refused as a bare "must be above zero". Returns the base amount and the rate used
/// (`None` when the user typed the base value). `doc_rate` is the document's own rate for the
/// document currency; it stands in for a line rate the line does not carry.
#[allow(clippy::too_many_arguments)]
async fn foreign_base(
    ctx: &Ctx,
    l: &Value,
    index: usize,
    code: &str,
    amount: i128,
    date: &str,
    base_code: &str,
    doc_rate: Option<&str>,
) -> Result<(i128, Option<String>)> {
    let at = |f: &str| format!("lines/{index}/{f}");
    let bad = |message: &str, field: String| {
        Code::Validation.with(message.to_string(), &[("field", field)])
    };
    let given = match l.get("base_minor") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if s.trim().is_empty() => None,
        v => Some(util::parse_minor(v, &at("base_minor"))?),
    };
    if let Some(b) = given {
        if b <= 0 {
            return Err(bad("the base value must be above zero", at("base_minor")));
        }
        return Ok((b, None));
    }
    let scale_of =
        |u: sotun_store::Record| u.get("scale").and_then(Value::as_u64).unwrap_or(0) as u32;
    let unit = st::find_one(ctx, "ledger", "unit", json!({ "code": code }))
        .await?
        .ok_or_else(|| bad("unknown currency", at("unit")))?;
    let base = st::find_one(ctx, "ledger", "unit", json!({ "code": base_code }))
        .await?
        .ok_or_else(|| bad("unknown base currency", at("unit")))?;
    let manual = l
        .get("rate")
        .and_then(Value::as_str)
        .or(doc_rate)
        .map(str::trim)
        .filter(|r| !r.is_empty());
    let (rate, text) =
        match manual {
            Some(r) => match r.parse::<Decimal>() {
                Ok(d) if d > Decimal::ZERO && d.scale() <= 12 => (d, r.to_string()),
                _ => return Err(bad("the rate must be a positive number", at("rate"))),
            },
            None => {
                let rows = fx::rate_rows(ctx).await?;
                match fx::rate_on(&rows, code, date) {
                    Some(d) => (d, d.normalize().to_string()),
                    None => {
                        let msg = format!("no {code} rate on {date}: enter the base value");
                        return Err(Code::RateMissing.error().detail(msg.clone()).with_errors(
                            vec![FieldError::new(at("base_minor"), "money.rate_missing", msg)],
                        ));
                    }
                }
            }
        };
    let value = fx::convert(amount, scale_of(unit), rate, scale_of(base))
        .ok_or_else(|| bad("the base value must be above zero", at("base_minor")))?;
    Ok((value, Some(text)))
}

/// `sb_ledger.opening.post`: `{date, lines, memo?}`; a line is `{account_id, amount_minor}` (a cash
/// box or bank) or `{party_id, side: owes_us|we_owe, amount_minor}`. `kind` is `opening` (default),
/// `capital_in` or `capital_out`; a withdrawal takes money lines only. The document may name one
/// foreign `currency` and its `rate` (units of base per unit): party lines without their own `unit`
/// are held in that currency, and every line in it without its own rate or base value uses that
/// rate. Answers `{id, number}`.
pub async fn post(ctx: &Ctx, input: &Value) -> Result<Value> {
    // one transaction: the number, the entry and its lines commit together or not at all
    sotun_engine::unit(ctx, post_in_unit(ctx, input)).await
}

async fn post_in_unit(ctx: &Ctx, input: &Value) -> Result<Value> {
    let bad = |message: &str, field: String| {
        Code::Validation.with(message.to_string(), &[("field", field)])
    };
    let date = input
        .get("date")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    sarbast_posting::posting::check_date(&date)?;
    let kind = input
        .get("kind")
        .and_then(Value::as_str)
        .unwrap_or("opening");
    let (purpose, title) = match kind {
        "opening" => ("opening", "Opening document"),
        "capital_in" => ("capital", "Capital increase"),
        "capital_out" => ("capital", "Capital withdrawal"),
        _ => return Err(bad("opening, capital_in or capital_out", "kind".into())),
    };
    let withdraw = kind == "capital_out";
    let raw = input
        .get("lines")
        .and_then(Value::as_array)
        .filter(|l| !l.is_empty() && l.len() <= MAX_LINES)
        .ok_or_else(|| bad("1 to 200 lines", "lines".into()))?;
    let unit = util::base_unit(ctx).await?;
    let doc_unit = input
        .get("currency")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|c| !c.is_empty() && *c != unit)
        .map(str::to_string);
    let doc_rate = input
        .get("rate")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|r| !r.is_empty());
    if doc_rate.is_some() && doc_unit.is_none() {
        return Err(bad(
            "choose the document currency for this rate",
            "currency".into(),
        ));
    }
    // the document rate belongs to the document currency only
    let rate_for = |code: &str| doc_rate.filter(|_| doc_unit.as_deref() == Some(code));
    let mut lines = Vec::with_capacity(raw.len() + 1);
    // debit minus credit of the lines so far
    let mut net = 0i128;
    // per foreign unit: debit minus credit in that unit and in base
    let mut foreign: std::collections::BTreeMap<String, (i128, i128)> = Default::default();
    for (i, l) in raw.iter().enumerate() {
        let at = |f: &str| format!("lines/{i}/{f}");
        let amount = util::parse_minor(l.get("amount_minor"), &at("amount_minor"))?;
        if amount <= 0 {
            return Err(bad("the amount must be above zero", at("amount_minor")));
        }
        let id = |f: &str| {
            l.get(f)
                .and_then(Value::as_str)
                .and_then(|s| Uuid::try_parse(s).ok())
        };
        if let Some(party) = id("party_id") {
            if withdraw {
                return Err(bad("a withdrawal takes money lines", at("party_id")));
            }
            st::get(ctx, "party", "party", party)
                .await
                .map_err(|_| bad("unknown party", at("party_id")))?;
            // a party may owe or be owed in another currency (SB-37): its own unit plus the base worth
            let code = match l
                .get("unit")
                .and_then(Value::as_str)
                .filter(|c| !c.is_empty())
            {
                Some(c) => Some(c.to_string()).filter(|c| *c != unit),
                None => doc_unit.clone(),
            };
            let base = match &code {
                Some(c) => {
                    Some(foreign_base(ctx, l, i, c, amount, &date, &unit, rate_for(c)).await?)
                }
                None => None,
            };
            let (sign, key) = match l.get("side").and_then(Value::as_str) {
                Some("owes_us") => (1, keys::AR),
                Some("we_owe") => (-1, keys::AP),
                _ => return Err(bad("owes_us or we_owe", at("side"))),
            };
            let put = |code: &str| {
                if sign > 0 {
                    LineDraft::dr(AccountRef::key(key), code, amount).party(party)
                } else {
                    LineDraft::cr(AccountRef::key(key), code, amount).party(party)
                }
            };
            match (code, base) {
                (Some(code), Some((base, rate))) => {
                    let mut line = put(&code).with_base(base);
                    if let Some(r) = rate {
                        line = line.rate(&r);
                    }
                    lines.push(line);
                    let e = foreign.entry(code).or_insert((0, 0));
                    e.0 += sign * amount;
                    e.1 += sign * base;
                }
                _ => {
                    lines.push(put(&unit));
                    net += sign * amount;
                }
            }
        } else {
            let missing = || bad("choose a cash account or a party", at("account_id"));
            let cash = id("account_id").ok_or_else(missing)?;
            let rec = st::get(ctx, "money", "cash_account", cash)
                .await
                .map_err(|_| missing())?;
            // a box in another currency is posted in its own unit with its base value
            let mut code = unit.clone();
            if let Some(id) = st::uuid_of(&rec, "unit") {
                let held = st::get(ctx, "ledger", "unit", id).await?;
                if let Some(c) = st::str_of(&held, "code") {
                    code = c.to_string();
                }
            }
            let account = st::uuid_of(&rec, "account").ok_or_else(missing)?;
            let account = AccountRef::Id(account);
            let mut line = if withdraw {
                LineDraft::cr(account, &code, amount)
            } else {
                LineDraft::dr(account, &code, amount)
            };
            let sign = if withdraw { -1 } else { 1 };
            if code == unit {
                net += sign * amount;
            } else {
                let (base, rate) =
                    foreign_base(ctx, l, i, &code, amount, &date, &unit, rate_for(&code)).await?;
                line = line.with_base(base);
                if let Some(r) = rate {
                    line = line.rate(&r);
                }
                let e = foreign.entry(code).or_insert((0, 0));
                e.0 += sign * amount;
                e.1 += sign * base;
            }
            lines.push(line);
        }
    }
    let capital = AccountRef::key(keys::OPENING_BALANCE);
    if net > 0 {
        lines.push(LineDraft::cr(capital, &unit, net));
    } else if net < 0 {
        lines.push(LineDraft::dr(capital, &unit, -net));
    }
    for (code, (amt, base)) in foreign {
        let capital = AccountRef::key(keys::OPENING_BALANCE);
        if amt > 0 {
            lines.push(LineDraft::cr(capital, &code, amt).with_base(base));
        } else if amt < 0 {
            lines.push(LineDraft::dr(capital, &code, -amt).with_base(-base));
        }
    }

    let memo = input
        .get("memo")
        .and_then(Value::as_str)
        .filter(|m| !m.trim().is_empty())
        .unwrap_or(title)
        .to_string();
    let key = ctx.idempotency_key.clone().unwrap_or_default();
    let (source_kind, source_id) = if key.is_empty() {
        (String::new(), String::new())
    } else {
        (SOURCE_KIND.to_string(), key)
    };
    let entry = post_numbered(
        ctx,
        EntryDraft {
            date,
            memo,
            source_kind,
            source_id,
            purpose: purpose.into(),
            number: None,
            lines,
            ..Default::default()
        },
        "journal",
    )
    .await?;
    Ok(json!({ "id": entry.id, "number": entry.number.unwrap_or_default() }))
}
