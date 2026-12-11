//! The opening document (`sb_ledger.opening.post`): what the business starts with (cash and bank
//! balances, what parties owe or are owed), posted as one entry against the opening balance
//! (equity) account. The same document records a later capital increase or withdrawal (`kind`).

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use sarbast_posting::{AccountRef, Code, EntryDraft, LineDraft, keys, post_numbered, st};

use crate::util;

/// Source kind of opening documents; with the client's idempotency key it makes the replay key.
pub const SOURCE_KIND: &str = "ledger.opening";

/// Most lines one document takes.
const MAX_LINES: usize = 200;

/// `sb_ledger.opening.post`: `{date, lines, memo?}`; a line is `{account_id, amount_minor}` (a cash
/// box or bank) or `{party_id, side: owes_us|we_owe, amount_minor}`. `kind` is `opening` (default),
/// `capital_in` or `capital_out`; a withdrawal takes money lines only. Answers `{id, number}`.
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
    let mut lines = Vec::with_capacity(raw.len() + 1);
    // debit minus credit of the lines so far
    let mut net = 0i128;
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
            match l.get("side").and_then(Value::as_str) {
                Some("owes_us") => {
                    lines
                        .push(LineDraft::dr(AccountRef::key(keys::AR), &unit, amount).party(party));
                    net += amount;
                }
                Some("we_owe") => {
                    lines
                        .push(LineDraft::cr(AccountRef::key(keys::AP), &unit, amount).party(party));
                    net -= amount;
                }
                _ => return Err(bad("owes_us or we_owe", at("side"))),
            }
        } else {
            let missing = || bad("choose a cash account or a party", at("account_id"));
            let cash = id("account_id").ok_or_else(missing)?;
            let rec = st::get(ctx, "money", "cash_account", cash)
                .await
                .map_err(|_| missing())?;
            // the entry is posted in the base currency, so the box must hold it
            if let Some(id) = st::uuid_of(&rec, "unit") {
                let held = st::get(ctx, "ledger", "unit", id).await?;
                if st::str_of(&held, "code") != Some(unit.as_str()) {
                    return Err(bad("only base currency accounts", at("account_id")));
                }
            }
            let account = st::uuid_of(&rec, "account").ok_or_else(missing)?;
            let account = AccountRef::Id(account);
            if withdraw {
                lines.push(LineDraft::cr(account, &unit, amount));
                net -= amount;
            } else {
                lines.push(LineDraft::dr(account, &unit, amount));
                net += amount;
            }
        }
    }
    let capital = AccountRef::key(keys::OPENING_BALANCE);
    if net > 0 {
        lines.push(LineDraft::cr(capital, &unit, net));
    } else if net < 0 {
        lines.push(LineDraft::dr(capital, &unit, -net));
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
        },
        "journal",
    )
    .await?;
    Ok(json!({ "id": entry.id, "number": entry.number.unwrap_or_default() }))
}
