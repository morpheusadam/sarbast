//! Unrealised exchange gain or loss (Eqtesad D23): an explicit revaluation document.
//!
//! At a chosen date and rate the foreign money still held (cash, bank, receivables, payables) is
//! valued again in the base unit. Nothing changes in the foreign unit; each (account, party)
//! balance gets its base value moved to `balance * rate`, and the difference is posted to the
//! exchange gain and loss account through the clearing account (the same shape as `relieve`).
//! It is never automatic, and it is an ordinary entry, so it can be voided like any other.

use rust_decimal::Decimal;
use sarbast_posting::{AccountRef, Code, DocRate, EntryDraft, LineDraft, post_numbered, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::*;
use crate::exchange::{fx_clearing, gain_lines};
use crate::rates::{convert, in_rate, scale_of};

/// `source_kind` of a revaluation entry.
pub const SOURCE: &str = "money.revaluation";

/// One balance to move: an account (and party) holding `held` of the unit worth `old` in base.
struct Row {
    account: Uuid,
    account_name: String,
    party: Option<Uuid>,
    held: i128,
    old: i128,
    new: i128,
}

impl Row {
    /// What the base value changes by (debit minus credit orientation).
    fn diff(&self) -> i128 {
        self.new - self.old
    }
}

struct Plan {
    unit_code: String,
    base_code: String,
    date: String,
    rate: Decimal,
    rows: Vec<Row>,
}

fn bad(path: &str, issue: &str, msg: &str) -> sotun_types::Error {
    field_err(Code::Validation, path, issue, msg)
}

/// The balances to revalue at `date` and `rate`, for the unit in `input.unit`.
async fn plan(ctx: &Ctx, input: &Value) -> Result<Plan> {
    let date = in_date(ctx, input, "date").await?;
    let rate = in_rate(input, "rate")?.ok_or_else(|| {
        bad(
            "rate",
            "money.rate_required",
            "enter the rate to value the money at",
        )
    })?;
    let base = base_unit(ctx).await?.ok_or_else(|| {
        bad(
            "unit",
            "money.base_unit_missing",
            "the books have no base unit yet",
        )
    })?;
    let code = in_str(input, "unit").unwrap_or("").trim().to_uppercase();
    let unit_rec = match in_uuid(input, "unit_id") {
        Some(id) => st::get(ctx, "ledger", "unit", id).await?,
        None => st::find_one(ctx, "ledger", "unit", json!({ "code": code }))
            .await?
            .ok_or_else(|| {
                bad(
                    "unit",
                    "money.unit_unknown",
                    "this currency is not in the books",
                )
            })?,
    };
    let unit = st::id_of(&unit_rec)?;
    if unit == base {
        return Err(bad(
            "unit",
            "money.revalue_base_unit",
            "the base currency has no exchange difference",
        ));
    }
    let unit_code = st::str_of(&unit_rec, "code").unwrap_or("").to_string();
    let base_rec = st::get(ctx, "ledger", "unit", base).await?;
    let base_code = st::str_of(&base_rec, "code").unwrap_or("").to_string();
    let (us, bs) = (scale_of(ctx, unit).await?, scale_of(ctx, base).await?);

    let mut tx = sql::read_tx(ctx).await?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let a = sql::table(ctx, "ledger", "account")?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select l.account, a.name as account_name, l.party, \
                sum(l.debit_minor - l.credit_minor)::text as held, \
                sum(l.base_debit_minor - l.base_credit_minor)::text as base \
         from {l} l join {e} e on e.id = l.entry join {a} a on a.id = l.account \
         where l.unit = $1 and e.state in {} and e.date <= $2::date \
           and a.type::text in ('asset', 'liability') \
           and coalesce(a.system_key, '') not in ('{}', '{}', '{}', '{}') \
         group by l.account, a.name, l.party \
         having sum(l.debit_minor - l.credit_minor) <> 0 \
         order by a.name, l.party nulls first",
        sql::COUNTED_STATES,
        sarbast_posting::keys::FX_CLEARING,
        sarbast_posting::keys::FX_GAIN_LOSS,
        // a cheque settles at the value it was written at, so its account is never restated
        sarbast_posting::keys::CHEQUES_ON_HAND,
        sarbast_posting::keys::CHEQUES_PAYABLE,
    )))
    .bind(unit)
    .bind(&date)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;

    let mut out = Vec::new();
    for r in rows {
        let held = parse_minor(&sqlx::Row::try_get::<String, _>(&r, "held")?)?;
        let old = parse_minor(&sqlx::Row::try_get::<String, _>(&r, "base")?)?;
        // a base value on the wrong side of the balance cannot be restated by this document
        if old != 0 && (old > 0) != (held > 0) {
            continue;
        }
        let Some(worth) = convert(held.abs(), us, rate, bs) else {
            continue;
        };
        let new = if held > 0 { worth } else { -worth };
        if new == old {
            continue;
        }
        out.push(Row {
            account: sqlx::Row::try_get(&r, "account")?,
            account_name: sqlx::Row::try_get(&r, "account_name")?,
            party: sqlx::Row::try_get(&r, "party")?,
            held,
            old,
            new,
        });
    }
    Ok(Plan {
        unit_code,
        base_code,
        date,
        rate,
        rows: out,
    })
}

fn preview_json(p: &Plan) -> Value {
    let total: i128 = p.rows.iter().map(Row::diff).sum();
    json!({
        "unit": p.unit_code,
        "date": p.date,
        "rate": sarbast_posting::fx::rate_text(p.rate),
        "rows": p.rows.iter().map(|r| json!({
            "account_id": r.account,
            "account": r.account_name,
            "party_id": r.party,
            "held": money(&p.unit_code, r.held),
            "old_value": money(&p.base_code, r.old),
            "new_value": money(&p.base_code, r.new),
            "difference": money(&p.base_code, r.diff()),
        })).collect::<Vec<_>>(),
        "total": money(&p.base_code, total),
    })
}

/// `sb_money.fx.revalue_preview {unit, rate, date}`: what a revaluation would change; posts nothing.
pub async fn preview(ctx: &Ctx, input: &Value) -> Result<Value> {
    Ok(preview_json(&plan(ctx, input).await?))
}

/// `sb_money.fx.revalue {unit, rate, date, note?}`: post the revaluation document and answer
/// `{id, number, total, rows}`. Nothing to restate is a validation error, so asking twice at the
/// same rate posts once.
pub async fn post(ctx: &Ctx, input: &Value) -> Result<Value> {
    let p = plan(ctx, input).await?;
    if p.rows.is_empty() {
        return Err(bad(
            "rate",
            "money.nothing_to_revalue",
            "no balance changes at this date and rate",
        ));
    }
    let clearing = fx_clearing(ctx).await?;
    let cl = AccountRef::Id(clearing);
    let mut lines = Vec::new();
    let mut total = 0i128;
    for r in &p.rows {
        total += r.diff();
        let acc = AccountRef::Id(r.account);
        let tag = |l: LineDraft| match r.party {
            Some(id) => l.party(id),
            None => l,
        };
        let (held, new, old) = (r.held.abs(), r.new.abs(), r.old.abs());
        let code = p.unit_code.as_str();
        if r.held > 0 {
            // asset side: the balance's base value moves from `old` to `new` with no unit change
            lines.push(tag(LineDraft::dr(acc.clone(), code, held).with_base(new)));
            lines.push(LineDraft::cr(cl.clone(), code, held).with_base(new));
            lines.push(tag(LineDraft::cr(acc, code, held).with_base(old)));
            lines.push(LineDraft::dr(cl.clone(), code, held).with_base(old));
        } else {
            lines.push(tag(LineDraft::cr(acc.clone(), code, held).with_base(new)));
            lines.push(LineDraft::dr(cl.clone(), code, held).with_base(new));
            lines.push(tag(LineDraft::dr(acc, code, held).with_base(old)));
            lines.push(LineDraft::cr(cl.clone(), code, held).with_base(old));
        }
    }
    lines.extend(gain_lines(ctx, clearing, total, &p.base_code).await?);
    let note = in_str(input, "note").unwrap_or("").trim();
    let memo = if note.is_empty() {
        format!("Revaluation of {} at {}", p.unit_code, p.rate.normalize())
    } else {
        note.to_string()
    };
    let key = ctx
        .idempotency_key
        .clone()
        .unwrap_or_else(|| Uuid::now_v7().to_string());
    let entry = post_numbered(
        ctx,
        EntryDraft {
            date: p.date.clone(),
            memo,
            source_kind: SOURCE.into(),
            source_id: key,
            purpose: "revaluation".into(),
            number: None,
            lines,
            rate: Some(DocRate {
                doc_unit: p.unit_code.clone(),
                rate: sarbast_posting::fx::rate_text(p.rate),
                source: "manual".into(),
                date: Some(p.date.clone()),
                at: Some(crate::rates::now_stamp()),
            }),
        },
        "journal",
    )
    .await?;
    let mut out = preview_json(&p);
    out["id"] = json!(entry.id);
    out["number"] = json!(entry.number.unwrap_or_default());
    Ok(out)
}
