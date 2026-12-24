//! Bank reconciliation (statement lines matched to ledger lines) and the cash count.

use std::collections::HashMap;

use sarbast_posting::errors::map_store;
use sarbast_posting::{AccountRef, Code, EntryDraft, LineDraft, keys, post, records, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::*;
use crate::payments::need_uuid;

/// Denominations used when the company's country profile names none (Iraqi dinar notes).
const DEFAULT_DENOMINATIONS: [&str; 7] = ["50000", "25000", "10000", "5000", "1000", "500", "250"];

/// One ledger line of a cash account: (id, date, memo, signed amount).
struct BookLine {
    id: Uuid,
    date: String,
    memo: String,
    amount: i128,
}

async fn book_lines(ctx: &Ctx, account: Uuid, unit: Uuid) -> Result<Vec<BookLine>> {
    let mut tx = sql::read_tx(ctx).await?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select l.id, e.date::text as date, \
         coalesce(nullif(l.memo, ''), e.memo, '') as memo, \
         (l.debit_minor - l.credit_minor)::text as amt \
         from {l} l join {e} e on e.id = l.entry \
         where l.account = $1 and l.unit = $2 and e.state in {} \
         order by e.date, e.number, l.seq",
        sql::COUNTED_STATES
    )))
    .bind(account)
    .bind(unit)
    .fetch_all(tx.conn())
    .await?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let amt: String = sqlx::Row::try_get(&row, "amt")?;
        out.push(BookLine {
            id: sqlx::Row::try_get(&row, "id")?,
            date: sqlx::Row::try_get(&row, "date")?,
            memo: sqlx::Row::try_get(&row, "memo")?,
            amount: parse_minor(&amt)?,
        });
    }
    tx.commit().await?;
    Ok(out)
}

/// `core.bankrec.get`: the account's statement lines and ledger lines side by side, with matches.
pub async fn get(ctx: &Ctx, input: &Value) -> Result<Value> {
    let acc = cash_acc(ctx, in_uuid(input, "account_id"), "account_id").await?;
    let statement = st::list_all(
        ctx,
        APP,
        "statement_line",
        Some(json!({ "cash_account": acc.id.to_string() })),
        &["date"],
    )
    .await?;
    let book = match (acc.ledger, acc.unit_id) {
        (Some(l), Some(u)) => book_lines(ctx, l, u).await?,
        _ => Vec::new(),
    };
    let mut by_book: HashMap<Uuid, Uuid> = HashMap::new();
    let mut st_rows = Vec::with_capacity(statement.len());
    let mut st_total: i128 = 0;
    for r in &statement {
        let id = st::id_of(r)?;
        let m = st::uuid_of(r, "match_line");
        if let Some(b) = m {
            by_book.insert(b, id);
        }
        let amt = st::minor_of(r, "amount_minor");
        st_total += amt;
        st_rows.push(json!({
            "id": id,
            "date": st::str_of(r, "date").unwrap_or(""),
            "memo": st::str_of(r, "memo").unwrap_or(""),
            "amount": money(&acc.unit, amt),
            "match_id": m,
        }));
    }
    let mut book_total: i128 = 0;
    let book_rows: Vec<Value> = book
        .iter()
        .map(|b| {
            book_total += b.amount;
            json!({
                "id": b.id,
                "date": b.date,
                "memo": b.memo,
                "amount": money(&acc.unit, b.amount),
                "match_id": by_book.get(&b.id),
            })
        })
        .collect();
    Ok(json!({
        "account_id": acc.id,
        "statement_balance": money(&acc.unit, st_total),
        "book_balance": money(&acc.unit, book_total),
        "statement": st_rows,
        "book": book_rows,
    }))
}

/// `core.bankrec.match`: link a statement line to one ledger line of the same account
/// (`book_id: null` unlinks it). A ledger line matches at most one statement line.
pub async fn match_line(ctx: &Ctx, input: &Value) -> Result<Value> {
    let sid = need_uuid(input, "statement_id")?;
    let line = st::get(ctx, APP, "statement_line", sid).await?;
    let book_id = in_uuid(input, "book_id");
    if input.get("book_id").is_some_and(|v| !v.is_null()) && book_id.is_none() {
        return Err(field_err(
            Code::Validation,
            "book_id",
            "validation",
            "a valid id is needed",
        ));
    }
    if let Some(b) = book_id {
        let acc = cash_acc(ctx, st::uuid_of(&line, "cash_account"), "statement_id").await?;
        let found = match (acc.ledger, acc.unit_id) {
            (Some(l), Some(u)) => book_lines(ctx, l, u).await?.iter().any(|x| x.id == b),
            _ => false,
        };
        if !found {
            return Err(field_err(
                Code::Validation,
                "book_id",
                "money.book_line",
                "that ledger line is not on this account",
            ));
        }
        let taken = st::list_all(
            ctx,
            APP,
            "statement_line",
            Some(json!({ "match_line": b.to_string() })),
            &[],
        )
        .await?;
        if taken.iter().any(|r| st::id_of(r).ok() != Some(sid)) {
            return Err(field_err(
                Code::Validation,
                "book_id",
                "money.already_matched",
                "that ledger line is already matched",
            ));
        }
    }
    st::update(
        ctx,
        APP,
        "statement_line",
        sid,
        st::version_of(&line),
        &st::rec(json!({ "match_line": book_id.map(|b| b.to_string()) })),
        &["match_line"],
    )
    .await?;
    Ok(json!({ "ok": true }))
}

/// The default cash account of the count: the first active `cash` account by code.
async fn count_account(ctx: &Ctx, input: &Value) -> Result<CashAcc> {
    if let Some(id) = in_uuid(input, "account_id") {
        return cash_acc(ctx, Some(id), "account_id").await;
    }
    let first = st::find_one(
        ctx,
        APP,
        "cash_account",
        json!({ "active": true, "kind": "cash" }),
    )
    .await?;
    cash_acc(ctx, first.and_then(|r| st::id_of(&r).ok()), "account_id").await
}

/// Denominations from the company's country profile (`data.denominations`), else the default.
async fn denominations(ctx: &Ctx) -> Result<Vec<String>> {
    let code = company(ctx)
        .await?
        .and_then(|c| st::str_of(&c, "country_profile").map(str::to_string));
    if let Some(code) = code
        && let Some(p) =
            st::find_one(ctx, "setup", "country_profile", json!({ "code": code })).await?
        && let Some(list) = p
            .get("data")
            .and_then(|d| d.get("denominations"))
            .and_then(Value::as_array)
    {
        let out: Vec<String> = list
            .iter()
            .filter_map(|v| match v {
                Value::String(s) => Some(s.clone()),
                Value::Number(n) => Some(n.to_string()),
                _ => None,
            })
            .collect();
        if !out.is_empty() {
            return Ok(out);
        }
    }
    Ok(DEFAULT_DENOMINATIONS
        .iter()
        .map(|s| s.to_string())
        .collect())
}

/// `core.cashcount.setup`: the cash account to count, its book balance and the note values.
pub async fn setup(ctx: &Ctx, input: &Value) -> Result<Value> {
    let acc = count_account(ctx, input).await?;
    let expected = acc_balance(ctx, &acc).await?;
    Ok(json!({
        "account_id": acc.id,
        "expected": money(&acc.unit, expected),
        "denominations": denominations(ctx).await?,
    }))
}

/// `core.cashcount.save`: record a count. A difference posts to `cash_over_short`
/// (over: Dr cash / Cr over-short; short: the reverse).
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    let acc = count_account(ctx, input).await?;
    let counted = in_minor(input, "counted_minor")
        .filter(|c| *c >= 0)
        .ok_or_else(|| {
            field_err(
                Code::Validation,
                "counted_minor",
                "validation",
                "the counted amount must be zero or more",
            )
        })?;
    let date = in_date(input, "date")?;
    let ledger = acc.ledger_or("account_id")?;
    let unit_id = acc.unit_or()?;
    let expected = acc_balance(ctx, &acc).await?;
    let diff = counted - expected;
    let base = base_unit(ctx).await?;
    // a difference in a foreign box is valued at the typed/table rate, else at the rate the
    // books already carry for that box (its average cost), never silently at zero
    let mut doc_rate = None;
    let base_minor = if diff == 0 {
        0
    } else {
        match crate::rates::resolve(ctx, input, unit_id, &acc.unit, base, diff.abs()).await {
            Ok(fz) => {
                doc_rate = fz.doc_rate(&acc.unit);
                fz.base_minor
            }
            Err(e) if e.code == "rate_missing" => {
                let b = base.ok_or(e)?;
                let (us, bs) = (
                    crate::rates::scale_of(ctx, unit_id).await?,
                    crate::rates::scale_of(ctx, b).await?,
                );
                let r = crate::rates::carried_rate(ctx, ledger, unit_id, us, bs)
                    .await?
                    .ok_or_else(|| {
                        sarbast_posting::Code::RateMissing.with(
                            format!(
                                "the {} box has no rate to value the difference; give base_minor or set the rate",
                                acc.unit
                            ),
                            &[("unit", acc.unit.clone())],
                        )
                    })?;
                let bm = crate::rates::convert(diff.abs(), us, r, bs).ok_or_else(|| {
                    sarbast_posting::Code::RateMissing
                        .with("the difference cannot be valued".to_string(), &[])
                })?;
                doc_rate = Some(sarbast_posting::DocRate {
                    doc_unit: acc.unit.clone(),
                    rate: sarbast_posting::fx::rate_text(r),
                    source: "carried".into(),
                    date: None,
                    at: None,
                });
                bm
            }
            Err(e) => return Err(e),
        }
    };
    let note = in_str(input, "note").unwrap_or("");
    let mut draft = st::rec(json!({
        "cash_account": acc.id.to_string(),
        "date": date,
        "expected_minor": st::minor_json(expected),
        "counted_minor": st::minor_json(counted),
        "difference_minor": st::minor_json(diff),
    }));
    if !note.is_empty() {
        draft.insert("note".into(), json!(note));
    }
    let rec = records::create(ctx, &CASH_COUNT, draft)
        .await
        .map_err(map_store)?;
    let id = st::id_of(&rec)?;
    let number = match next_number(ctx, "cashcount").await {
        Ok(n) => n,
        Err(e) => {
            discard(ctx, "cash_count", &rec).await;
            return Err(e);
        }
    };
    let mut patch = json!({ "number": number });
    if diff != 0 {
        let amt = diff.abs();
        let cash = AccountRef::Id(ledger);
        let os = AccountRef::key(keys::CASH_OVER_SHORT);
        let lines = if diff > 0 {
            vec![
                LineDraft::dr(cash, &acc.unit, amt).with_base(base_minor),
                LineDraft::cr(os, &acc.unit, amt).with_base(base_minor),
            ]
        } else {
            vec![
                LineDraft::dr(os, &acc.unit, amt).with_base(base_minor),
                LineDraft::cr(cash, &acc.unit, amt).with_base(base_minor),
            ]
        };
        let entry = match post(
            ctx,
            EntryDraft {
                date,
                memo: if note.is_empty() {
                    format!("cash count {number}")
                } else {
                    note.to_string()
                },
                source_kind: "money.cash_count".into(),
                source_id: id.to_string(),
                purpose: "difference".into(),
                number: Some(number.clone()),
                lines,
                rate: doc_rate,
                ..Default::default()
            },
        )
        .await
        {
            Ok(e) => e,
            Err(e) => {
                discard(ctx, "cash_count", &rec).await;
                return Err(e);
            }
        };
        patch["journal_entry"] = json!(entry.id.to_string());
    }
    records::update(ctx, &CASH_COUNT, id, st::version_of(&rec), st::rec(patch)).await?;
    Ok(json!({ "id": id, "number": number }))
}
