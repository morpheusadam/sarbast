//! The home desk (`sb_setup.home.desk`) and the owner dashboard (`sb_setup.dashboard.get`).
//!
//! Revenue is read from the ledger, not from invoices: the net of the income accounts (sales less
//! sales returns; FX gains are left out) over the period, in the base unit. Counts, categories
//! and top customers come from posted sale invoices. Everything is dated by the business date.

use std::collections::HashMap;

use rust_decimal::Decimal;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;
use time::{Date, Duration};

use sarbast_ledger::accounts::{AccRow, sums};
use sarbast_ledger::reports::{CASH_FLOW_MONTHS, cash_flow_body};
use sarbast_posting::sql;

use crate::util::{self, num};

/// Documents shown on the desk.
pub const RECENT: usize = 6;
/// Open inbox items shown on the desk.
pub const TASKS: usize = 4;
/// Days in the dashboard sales trend.
pub const TREND_DAYS: i64 = 30;
/// Customers in the dashboard top list.
pub const TOP_CUSTOMERS: i64 = 5;

/// True for the accounts that make up revenue.
pub fn is_revenue(a: &AccRow) -> bool {
    !a.is_group && a.kind == "income" && a.system_key.as_deref() != Some("fx_gain_loss")
}

fn total(rows: &[AccRow], pick: impl Fn(&AccRow) -> bool) -> i128 {
    rows.iter()
        .filter(|a| !a.is_group && pick(a))
        .map(AccRow::balance)
        .sum()
}

fn keyed(rows: &[AccRow], key: &str) -> i128 {
    total(rows, |a| a.system_key.as_deref() == Some(key))
}

/// Net revenue from `from` to `to` (inclusive).
pub async fn revenue(ctx: &Ctx, from: Date, to: Date) -> Result<i128> {
    let rows = sums(ctx, Some(&util::fmt_date(from)), Some(&util::fmt_date(to))).await?;
    Ok(total(&rows, is_revenue))
}

/// Balance of the money accounts to `to`; `cash_only` leaves banks out.
pub async fn money_on_hand(ctx: &Ctx, to: Date, cash_only: bool) -> Result<i128> {
    let ids = util::money_accounts(ctx, cash_only).await?;
    let rows = sums(ctx, None, Some(&util::fmt_date(to))).await?;
    Ok(total(&rows, |a| ids.contains(&a.id)))
}

/// Posted sale invoices dated `d`.
pub async fn sales_count(ctx: &Ctx, d: Date) -> Result<i64> {
    let mut tx = sql::read_tx(ctx).await?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let row = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select count(*) as n from {inv} \
         where kind::text = 'sale' and state::text = 'posted' and archived_at is null \
           and \"date\" = $1::date"
    )))
    .bind(util::fmt_date(d))
    .fetch_one(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(row.get::<Option<i64>, _>("n").unwrap_or(0))
}

/// `sb_setup.home.desk`.
pub async fn home(ctx: &Ctx) -> Result<Value> {
    let d = sarbast_ledger::close::business_date(ctx).await?;
    let unit = util::base_unit(ctx).await?;
    let me = ctx.principal.user_id;
    let user_name = util::members(ctx)
        .await
        .into_iter()
        .find(|m| Some(m.user_id) == me)
        .map(|m| m.name())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| sarbast_ledger::documents::short_user(me));
    // Sales & Inventory: every member opens the desk, but each block only shows what the caller
    // may already read elsewhere.
    let shop = sarbast_posting::shop_roles::shop_edition(ctx).await?;
    let sees = |cap: &str| {
        !shop
            || ["sb_setup.dashboard.get", cap]
                .iter()
                .any(|c| ctx.kernel().check_access(ctx, c).is_ok())
    };
    // recent documents and open tasks include purchases: not for a restricted shop role
    let restricted = sarbast_posting::shop_roles::restricted(ctx);
    let mut recent: Vec<Value> = vec![];
    if !restricted
        && sees("sb_ledger.document.list")
        && let Value::Array(a) =
            sarbast_ledger::documents::newest(ctx, "", false, RECENT as i64).await?
    {
        recent = a;
    }
    let (mut sales, mut count) = (0, 0);
    // the shop's money is not for a restricted role; a storekeeper gets no sales figure either
    let keeper = restricted && !ctx.principal.has_role(sarbast_posting::shop_roles::SELLER);
    if !keeper && sees("sb_trade.invoice.list") {
        sales = revenue(ctx, d, d).await?;
        count = sales_count(ctx, d).await?;
    }
    // cash and receivables come out of the same balances: one pass over the books
    let (see_cash, see_people) = (
        !restricted && sees("sb_money.account.list"),
        !restricted && sees("sb_party.party.statement"),
    );
    let balances = if see_cash || see_people {
        Some(sums(ctx, None, Some(&util::fmt_date(d))).await?)
    } else {
        None
    };
    // the inbox checks the cash boxes against the same balances
    let mut tasks: Vec<Value> = vec![];
    if !restricted && sees("sb_setup.inbox.list") {
        tasks = crate::inbox::items(ctx, balances.as_deref())
            .await?
            .into_iter()
            .filter(|i| i["status"] == "open")
            .take(TASKS)
            .collect();
    }
    let balances = balances.unwrap_or_default();
    let cash = if see_cash {
        let money = util::money_accounts(ctx, false).await?;
        total(&balances, |a| money.contains(&a.id))
    } else {
        0
    };
    let receivables = if see_people {
        keyed(&balances, "ar")
    } else {
        0
    };
    Ok(json!({
        "user_name": user_name,
        "business_date": util::fmt_date(d),
        "open_documents": util::draft_count(ctx).await?.to_string(),
        "sales_today": util::money(&unit, sales),
        "sales_today_count": count.to_string(),
        "cash_on_hand": util::money(&unit, cash),
        "receivables_due": util::money(&unit, receivables),
        "recent": recent,
        "tasks": tasks,
    }))
}

/// Gross margin in percent with one decimal, "0" without revenue.
pub fn margin_pct(revenue: i128, gross_profit: i128) -> String {
    if revenue == 0 {
        return "0".into();
    }
    let pct = Decimal::from_i128_with_scale(gross_profit * 100, 0)
        / Decimal::from_i128_with_scale(revenue, 0);
    pct.round_dp(1).normalize().to_string()
}

/// `sb_setup.dashboard.get`.
pub async fn dashboard(ctx: &Ctx) -> Result<Value> {
    let d = sarbast_ledger::close::business_date(ctx).await?;
    let unit = util::base_unit(ctx).await?;
    let m = |n: i128| util::money(&unit, n);

    let month = util::month_start(d);
    let prev = util::add_months(d, -1);
    let month_rows = sums(ctx, Some(&util::fmt_date(month)), Some(&util::fmt_date(d))).await?;
    let revenue_month = total(&month_rows, is_revenue);
    let cogs = keyed(&month_rows, "cogs");
    let gross_profit = revenue_month - cogs;
    let revenue_prev = revenue(ctx, prev, sarbast_ledger::util::month_end(prev)).await?;
    let balances = sums(ctx, None, Some(&util::fmt_date(d))).await?;

    let trend_from = d - Duration::days(TREND_DAYS - 1);
    let daily = daily_revenue(ctx, trend_from, d).await?;
    let sales_trend: Vec<Value> = (0..TREND_DAYS)
        .map(|i| {
            let day = util::fmt_date(trend_from + Duration::days(i));
            let n = daily.get(&day).copied().unwrap_or(0);
            json!({ "date": day, "amount": m(n) })
        })
        .collect();

    let by_category: Vec<Value> = categories(ctx, month, d, &unit)
        .await?
        .into_iter()
        .map(|(label, n)| json!({ "label": label, "amount": m(n) }))
        .collect();
    let top_customers: Vec<Value> = top_customers(ctx, trend_from, d, &unit)
        .await?
        .into_iter()
        .map(|(name, n)| json!({ "name": name, "amount": m(n) }))
        .collect();

    let first = util::add_months(d, 1 - CASH_FLOW_MONTHS);
    let moves = cash_moves(ctx, first, d).await?;
    let body = cash_flow_body(&unit, first, &moves, false);
    let cash_flow: Vec<Value> = body["rows"]
        .as_array()
        .map(|rows| {
            rows.iter()
                .map(|r| json!({ "month": r["month"], "inflow": r["inflow"], "outflow": r["outflow"] }))
                .collect()
        })
        .unwrap_or_default();

    Ok(json!({
        "revenue_month": m(revenue_month),
        "revenue_prev_month": m(revenue_prev),
        "gross_profit": m(gross_profit),
        "gross_margin_pct": margin_pct(revenue_month, gross_profit),
        "cash_and_bank": m(money_on_hand(ctx, d, false).await?),
        "receivables": m(keyed(&balances, "ar")),
        "payables": m(keyed(&balances, "ap")),
        "sales_trend": sales_trend,
        "by_category": by_category,
        "top_customers": top_customers,
        "cash_flow": cash_flow,
    }))
}

/// Net revenue per day (`YYYY-MM-DD` -> minor units) from `from` to `to`.
async fn daily_revenue(ctx: &Ctx, from: Date, to: Date) -> Result<HashMap<String, i128>> {
    let mut tx = sql::read_tx(ctx).await?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let a = sql::table(ctx, "ledger", "account")?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select e.\"date\"::text as d, sum(l.base_credit_minor - l.base_debit_minor)::text as n \
         from {l} l join {e} e on e.id = l.entry join {a} a on a.id = l.account \
         where a.\"type\"::text = 'income' and coalesce(a.system_key, '') <> 'fx_gain_loss' \
           and e.state in {states} and e.archived_at is null and l.archived_at is null \
           and e.\"date\" >= $1::date and e.\"date\" <= $2::date \
         group by e.\"date\"",
        states = sql::COUNTED_STATES
    )))
    .bind(util::fmt_date(from))
    .bind(util::fmt_date(to))
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(rows
        .iter()
        .map(|r| (r.get::<String, _>("d"), num(r, "n")))
        .collect())
}

/// Posted sale lines in the base unit by item kind (`goods`, `service`, `other` without an
/// item), largest first.
async fn categories(ctx: &Ctx, from: Date, to: Date, unit: &str) -> Result<Vec<(String, i128)>> {
    let mut tx = sql::read_tx(ctx).await?;
    let il = sql::table(ctx, "trade", "invoice_line")?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let it = sql::table(ctx, "stock", "item")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select coalesce(it.kind::text, 'other') as k, sum(il.line_total_minor)::text as n \
         from {il} il join {inv} i on i.id = il.invoice \
         left join {it} it on it.id = il.item left join {u} u on u.id = i.unit \
         where i.kind::text = 'sale' and i.state::text = 'posted' \
           and i.archived_at is null and il.archived_at is null \
           and i.\"date\" >= $1::date and i.\"date\" <= $2::date \
           and (i.unit is null or u.code = $3) \
         group by 1 order by sum(il.line_total_minor) desc"
    )))
    .bind(util::fmt_date(from))
    .bind(util::fmt_date(to))
    .bind(unit)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(rows
        .iter()
        .map(|r| (r.get::<String, _>("k"), num(r, "n")))
        .collect())
}

/// The customers with the largest posted sales in the base unit, largest first.
async fn top_customers(ctx: &Ctx, from: Date, to: Date, unit: &str) -> Result<Vec<(String, i128)>> {
    let mut tx = sql::read_tx(ctx).await?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let party = sql::table(ctx, "party", "party")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select p.name, sum(i.total_minor)::text as n \
         from {inv} i join {party} p on p.id = i.party left join {u} u on u.id = i.unit \
         where i.kind::text = 'sale' and i.state::text = 'posted' and i.archived_at is null \
           and i.\"date\" >= $1::date and i.\"date\" <= $2::date \
           and (i.unit is null or u.code = $3) \
         group by p.id, p.name order by sum(i.total_minor) desc, p.name limit {TOP_CUSTOMERS}"
    )))
    .bind(util::fmt_date(from))
    .bind(util::fmt_date(to))
    .bind(unit)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(rows
        .iter()
        .map(|r| (r.get::<String, _>("name"), num(r, "n")))
        .collect())
}

/// `(month start, net money effect of one entry)` pairs, as the ledger cash flow report reads
/// them.
async fn cash_moves(ctx: &Ctx, first: Date, to: Date) -> Result<Vec<(String, i128)>> {
    let cash = util::money_accounts(ctx, false).await?;
    let mut tx = sql::read_tx(ctx).await?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select date_trunc('month', e.\"date\")::date::text as m, \
                sum(l.base_debit_minor - l.base_credit_minor)::text as n \
         from {l} l join {e} e on e.id = l.entry \
         where l.account = any($1) and e.state in {states} \
           and e.archived_at is null and l.archived_at is null \
           and e.\"date\" >= $2::date and e.\"date\" <= $3::date \
         group by e.id, m",
        states = sql::COUNTED_STATES
    )))
    .bind(&cash)
    .bind(util::fmt_date(first))
    .bind(util::fmt_date(to))
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(rows
        .iter()
        .map(|r| (r.get::<String, _>("m"), num(r, "n")))
        .collect())
}
