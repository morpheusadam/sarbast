//! Fiscal years (`sb_ledger.year.list`, `sb_ledger.year.close`). There is no year table: the years
//! follow from the company's `fiscal_year_start` (MM-DD), so they can never overlap or leave a
//! gap. A start of 03-20 or 03-21 means Nowruz, 1 Farvardin, whichever Gregorian day that is.
//!
//! A year is `closed` (read-only) when nothing can be posted into it any more: the day lock reaches
//! its last day or closed months cover it. That is not yet a year close: `closing_due` says its
//! profit has not been moved. `year.close` posts the closing entry and locks the days up to the
//! year's end in one transaction; balances carry forward by themselves in a double-entry ledger.

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;
use time::{Date, Month};

use sarbast_posting::{Code, jalali, sql, st};

use crate::{close, util};

/// The most years listed: a typed-in date far in the past must not make thousands.
const MAX_YEARS: usize = 60;

/// First day of the fiscal year that begins in Gregorian year `y`.
fn start_in(month_day: &str, y: i32) -> Option<Date> {
    if matches!(month_day, "03-20" | "03-21") {
        return jalali::from_jalali(i64::from(y) - 621, 1, 1);
    }
    let (m, d) = month_day.split_once('-')?;
    let month = Month::try_from(m.parse::<u8>().ok()?).ok()?;
    let day: u8 = d.parse().ok()?;
    // 02-29 falls on 02-28 in other years
    Date::from_calendar_date(y, month, day.min(month.length(y))).ok()
}

/// The fiscal years that touch `first..=last`, oldest first, each as `(first day, last day)`.
pub fn ranges(month_day: &str, first: Date, last: Date) -> Vec<(Date, Date)> {
    let md = if start_in(month_day, 2000).is_some() {
        month_day
    } else {
        "01-01"
    };
    let mut out: Vec<(Date, Date)> = (first.year() - 1..=last.year())
        .filter_map(|y| Some((start_in(md, y)?, start_in(md, y + 1)?.previous_day()?)))
        .filter(|(from, to)| *to >= first && *from <= last)
        .collect();
    let extra = out.len().saturating_sub(MAX_YEARS);
    out.drain(..extra);
    out
}

/// Whether closed periods leave no day of `from..=to` open.
fn covered(from: Date, to: Date, spans: &[close::Span]) -> bool {
    let mut day = from;
    loop {
        let Some(end) = spans
            .iter()
            .filter(|s| s.closed && s.start <= day && s.end >= day)
            .map(|s| s.end)
            .max()
        else {
            return false;
        };
        match end.next_day() {
            Some(next) if end < to => day = next,
            _ => return true,
        }
    }
}

async fn month_day(ctx: &Ctx) -> Result<String> {
    let company = st::list(ctx, "setup", "company", None, &[], 1).await?;
    Ok(company
        .first()
        .and_then(|c| st::str_of(c, "fiscal_year_start"))
        .unwrap_or("")
        .to_string())
}

/// Dates of every document and entry still in draft.
async fn draft_dates(ctx: &Ctx) -> Result<Vec<String>> {
    let mut tx = sql::read_tx(ctx).await?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let pay = sql::table(ctx, "money", "payment")?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select \"date\"::text as d from {e} where state = 'draft' and archived_at is null \
         union all select \"date\"::text from {inv} where state = 'draft' and archived_at is null \
         union all select \"date\"::text from {pay} where state = 'draft' and archived_at is null"
    )))
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(rows
        .iter()
        .filter_map(|r| r.get::<Option<String>, _>("d"))
        .collect())
}

/// The first day anything was booked on, None for an empty book.
async fn first_posted_date(ctx: &Ctx) -> Result<Option<String>> {
    let mut tx = sql::read_tx(ctx).await?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let row = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select min(e.\"date\")::text as d from {e} e \
         where e.state in {states} and e.archived_at is null",
        states = sql::COUNTED_STATES
    )))
    .fetch_one(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(row.get::<Option<String>, _>("d"))
}

/// The years from the first booking up to today (or the latest booking, when later).
async fn years(ctx: &Ctx) -> Result<Vec<(Date, Date)>> {
    let today = util::today(ctx).await?;
    let date = |s: Option<String>| s.as_deref().and_then(util::parse_date);
    let first = date(first_posted_date(ctx).await?).map_or(today, |d| d.min(today));
    let last = date(close::latest_posted_date(ctx).await?).map_or(today, |d| d.max(today));
    Ok(ranges(&month_day(ctx).await?, first, last))
}

/// Drafts that closing the year ending on `to` would lock for good: every one dated up to then that
/// the day lock does not hold yet, earlier years included.
fn drafts_to_lose(drafts: &[String], lock: Option<&str>, to: &str) -> usize {
    drafts
        .iter()
        .filter(|d| d.as_str() <= to && lock.is_none_or(|l| d.as_str() > l))
        .count()
}

/// Whether the month starting at `month` holds the last day of a year that is still running or has
/// no closing entry yet. Locking such a month would keep that entry out for good.
pub(crate) async fn month_awaits_close(ctx: &Ctx, month: Date) -> Result<bool> {
    let today = util::today(ctx).await?;
    let end = util::month_end(month);
    let closings = close::closing_dates(ctx).await?;
    for (_, to) in ranges(&month_day(ctx).await?, month, end) {
        if to <= end
            && (to >= today || close::closing_due(ctx, &util::fmt_date(to), &closings).await?)
        {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `sb_ledger.year.list`: `{today, years: [{from, to, closed, closing_due, drafts}]}`, newest first.
/// `closing_due` is answered for ended years only.
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let today = util::today(ctx).await?;
    let lock = sarbast_posting::locked_through(ctx).await?;
    let spans = close::spans(ctx).await?;
    let drafts = draft_dates(ctx).await?;
    let closings = close::closing_dates(ctx).await?;
    let mut rows = Vec::new();
    for (from, to) in years(ctx).await?.into_iter().rev() {
        let (a, b) = (util::fmt_date(from), util::fmt_date(to));
        let closed = lock.as_ref().is_some_and(|l| *l >= b) || covered(from, to, &spans);
        let due = to < today && close::closing_due(ctx, &b, &closings).await?;
        let n = drafts_to_lose(&drafts, lock.as_deref(), &b);
        rows.push(json!({ "from": a, "to": b, "closed": closed, "closing_due": due, "drafts": n }));
    }
    Ok(json!({ "today": util::fmt_date(today), "years": rows }))
}

/// `sb_ledger.year.close {date}`: close the ended fiscal year whose last day is `date`: the
/// closing entry (unless one already covers it or there is no profit to move), then the day lock.
pub async fn close_year(ctx: &Ctx, input: &Value) -> Result<Value> {
    sotun_engine::unit(ctx, close_year_in_unit(ctx, input)).await
}

async fn close_year_in_unit(ctx: &Ctx, input: &Value) -> Result<Value> {
    sql::hold_books(ctx, true).await?;
    let date = util::date_field(input, "date")?;
    let bad = |m: &str| Code::Validation.with(m, &[("field", "date".into())]);
    let Some((_, to)) = years(ctx).await?.into_iter().find(|y| y.1 == date) else {
        return Err(bad("this is not the last day of a fiscal year"));
    };
    if to >= util::today(ctx).await? {
        return Err(bad("the year has not ended yet"));
    }
    let to = util::fmt_date(to);
    let lock = sarbast_posting::locked_through(ctx).await?;
    if drafts_to_lose(&draft_dates(ctx).await?, lock.as_deref(), &to) > 0 {
        return Err(Code::Validation.with(
            "finish or delete the drafts dated up to the end of this year first",
            &[("field", "drafts".into())],
        ));
    }
    let number = close::closing_entry(ctx, &to)
        .await?
        .map(|e| e["number"].clone());
    close::day(ctx, &json!({ "date": to })).await?;
    Ok(json!({ "ok": true, "number": number }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> Date {
        util::parse_date(s).unwrap()
    }

    fn text(md: &str, first: &str, last: &str) -> Vec<String> {
        ranges(md, d(first), d(last))
            .into_iter()
            .map(|(a, b)| format!("{}..{}", util::fmt_date(a), util::fmt_date(b)))
            .collect()
    }

    #[test]
    fn years_follow_the_start_day_without_gaps() {
        assert_eq!(
            text("01-01", "2025-06-01", "2026-02-01"),
            ["2025-01-01..2025-12-31", "2026-01-01..2026-12-31"]
        );
        assert_eq!(
            text("07-01", "2026-06-30", "2026-06-30"),
            ["2025-07-01..2026-06-30"]
        );
        assert_eq!(
            text("", "2026-05-05", "2026-05-05"),
            ["2026-01-01..2026-12-31"]
        );
    }

    #[test]
    fn a_nowruz_start_follows_farvardin() {
        // 1403 began on 2024-03-20 and was a leap year, 1404 on 2025-03-21
        assert_eq!(
            text("03-21", "2024-03-20", "2025-03-21"),
            ["2024-03-20..2025-03-20", "2025-03-21..2026-03-20"]
        );
    }

    #[test]
    fn closed_months_close_a_year_only_when_they_cover_it() {
        let span = |a: &str, b: &str| close::Span {
            start: d(a),
            end: d(b),
            closed: true,
            locked: false,
        };
        let halves = [
            span("2025-01-01", "2025-06-30"),
            span("2025-07-01", "2025-12-31"),
        ];
        assert!(covered(d("2025-01-01"), d("2025-12-31"), &halves));
        assert!(!covered(d("2025-01-01"), d("2025-12-31"), &halves[..1]));
    }
}
