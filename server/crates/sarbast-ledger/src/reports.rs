//! Ledger reports (SB-13) as `ReportResult`: trial balance, profit and loss, balance sheet, cash
//! flow and the daybook (entries by entry time). Every report takes `{from, to}` (dates, both required) and answers in base-unit
//! amounts over the counted states (`posted`, `reversed`).

use std::collections::{BTreeMap, HashSet};

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;
use time::Date;
use uuid::Uuid;

use sarbast_posting::inventory::Holding;
use sarbast_posting::{Code, inventory, sql};

use crate::accounts::{AccRow, operating_sums, sums};
use crate::util;

/// The reports of this crate, by key (`sb_ledger.report.<key>`).
pub const KEYS: [&str; 7] = [
    "trial_balance",
    "profit_loss",
    "balance_sheet",
    "cash_flow",
    "daybook",
    "account_balances",
    "expenses_by_category",
];

/// Months shown by the cash flow report (ending with the month of `to`).
pub const CASH_FLOW_MONTHS: i32 = 6;

/// Input schema shared by the reports: `from` and `to` required; the UI's `id` and any other
/// key pass.
pub fn schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["from", "to"],
        "properties": {
            "id": { "type": "string" },
            "from": { "type": "string", "format": "date" },
            "to": { "type": "string", "format": "date" },
            "calendar": { "type": "string", "enum": ["gregorian", "jalali"] }
        }
    })
}

/// Run report `key`.
pub async fn run(ctx: &Ctx, key: &str, input: &Value) -> Result<Value> {
    let from = util::date_field(input, "from")?;
    let to = util::date_field(input, "to")?;
    if from > to {
        return Err(Code::Validation.with("`from` is after `to`", &[("field", "from".into())]));
    }
    let unit = util::base_unit(ctx).await?;
    let body = match key {
        "trial_balance" => {
            let closing = inventory::holding(ctx, Some(&util::fmt_date(to))).await?;
            trial_balance(
                &unit,
                &sums(ctx, None, Some(&util::fmt_date(to))).await?,
                closing,
            )
        }
        "profit_loss" if crate::shop::on(ctx).await? => {
            crate::shop::profit_loss(ctx, &unit, from, to).await?
        }
        "profit_loss" => {
            let closing = inventory::holding(ctx, Some(&util::fmt_date(to)))
                .await?
                .net();
            let opening = match from.previous_day() {
                Some(d) => inventory::holding(ctx, Some(&util::fmt_date(d)))
                    .await?
                    .net(),
                None => 0,
            };
            profit_loss(
                &unit,
                &operating_sums(ctx, Some(&util::fmt_date(from)), Some(&util::fmt_date(to)))
                    .await?,
                closing - opening,
            )
        }
        "balance_sheet" => {
            let closing = inventory::holding(ctx, Some(&util::fmt_date(to))).await?;
            balance_sheet(
                &unit,
                &sums(ctx, None, Some(&util::fmt_date(to))).await?,
                closing,
            )
        }
        "cash_flow" => {
            cash_flow(
                ctx,
                &unit,
                to,
                input.get("calendar").and_then(Value::as_str) == Some("jalali"),
            )
            .await?
        }
        "daybook" if crate::shop::on(ctx).await? => {
            crate::shop::daybook(ctx, &unit, from, to).await?
        }
        "daybook" => daybook(ctx, &unit, from, to).await?,
        "account_balances" => crate::shop::account_balances(ctx, &unit, to).await?,
        "expenses_by_category" => {
            let jalali = input.get("calendar").and_then(Value::as_str) == Some("jalali");
            crate::shop::expenses(ctx, &unit, from, to, jalali).await?
        }
        _ => return Err(Code::NotFound.with("no such report", &[("id", key.into())])),
    };
    let mut out = json!({
        "id": input.get("id").and_then(Value::as_str).unwrap_or(key),
        "from": util::fmt_date(from),
        "to": util::fmt_date(to),
    });
    if let (Some(o), Value::Object(b)) = (out.as_object_mut(), body) {
        o.extend(b);
    }
    Ok(out)
}

fn col(key: &str, label: &str, kind: &str) -> Value {
    json!({ "key": key, "label": label, "kind": kind })
}

fn leaves(rows: &[AccRow]) -> impl Iterator<Item = &AccRow> {
    rows.iter().filter(|r| !r.is_group)
}

/// Name of the asset row that carries the gold on hand at its moving-average cost (D16).
pub const GOLD_INVENTORY: &str = "Gold inventory (at cost)";
/// Name of the asset row: metal parties owe the company, at the value it was booked at.
pub const GOLD_DUE_FROM: &str = "Gold owed by parties";
/// Name of the liability row: metal the company owes to parties, at the value it was booked at.
pub const GOLD_DUE_TO: &str = "Gold owed to parties";
/// Name of the equity row: the metal the shop started with.
pub const GOLD_CAPITAL: &str = "Gold opening capital (at value)";
/// Name of the offsetting row: the part of the gold purchases that is not yet a cost of sales.
pub const GOLD_INVENTORY_OFFSET: &str = "Gold inventory offset (cost of sales)";
/// Name of the profit and loss row that turns gold purchases into cost of sales.
pub const GOLD_INVENTORY_CHANGE: &str = "Change in gold inventory";

/// Trial balance as of `to`: every leaf account with a non-zero net, on its debit or credit side,
/// plus the metal positions in money (`metal`), balanced by the offset row.
pub fn trial_balance(unit: &str, rows: &[AccRow], metal: Holding) -> Value {
    let (mut dr, mut cr) = (0i128, 0i128);
    let mut out = Vec::new();
    for a in leaves(rows) {
        let net = a.debit - a.credit;
        if net == 0 {
            continue;
        }
        let (d, c) = if net > 0 { (net, 0) } else { (0, -net) };
        dr += d;
        cr += c;
        out.push(json!({
            "code": a.code,
            "name": a.name,
            "debit": util::money(unit, d),
            "credit": util::money(unit, c),
        }));
    }
    for (name, net) in [
        (GOLD_INVENTORY, metal.stock),
        (GOLD_DUE_FROM, metal.due_from),
        (GOLD_DUE_TO, -metal.due_to),
        (GOLD_CAPITAL, -metal.capital),
        (GOLD_INVENTORY_OFFSET, -metal.net()),
    ] {
        if net == 0 {
            continue;
        }
        let (d, c) = (net.max(0), (-net).max(0));
        dr += d;
        cr += c;
        out.push(json!({
            "code": "", "name": name,
            "debit": util::money(unit, d), "credit": util::money(unit, c),
        }));
    }
    json!({
        "columns": [
            col("code", "code", "text"),
            col("name", "account", "text"),
            col("debit", "debit", "money"),
            col("credit", "credit", "money"),
        ],
        "rows": out,
        "totals": { "code": "", "name": "", "debit": util::money(unit, dr), "credit": util::money(unit, cr) },
        "chart": null,
    })
}

/// Profit and loss over `[from, to]`: income accounts, then expense accounts negated, then the
/// change in gold inventory (`inventory_change`, closing less opening cost) so that gold purchases
/// count only as far as the gold was sold (cost of sales = opening + purchases - closing, D16);
/// the total is the net result.
pub fn profit_loss(unit: &str, rows: &[AccRow], inventory_change: i128) -> Value {
    let mut out = Vec::new();
    let mut net = 0i128;
    for kind in ["income", "expense"] {
        for a in leaves(rows).filter(|a| a.kind == kind) {
            let b = a.balance();
            if b == 0 {
                continue;
            }
            let v = if kind == "income" { b } else { -b };
            net += v;
            out.push(json!({ "name": a.name, "amount": util::money(unit, v) }));
        }
    }
    if inventory_change != 0 {
        net += inventory_change;
        out.push(
            json!({ "name": GOLD_INVENTORY_CHANGE, "amount": util::money(unit, inventory_change) }),
        );
    }
    json!({
        "columns": [col("name", "account", "text"), col("amount", "amount", "money")],
        "rows": out,
        "totals": { "name": "", "amount": util::money(unit, net) },
        "chart": { "kind": "bar", "label_key": "name", "value_key": "amount" },
    })
}

/// Name of the balance sheet row that carries income minus expenses to date.
pub const CURRENT_EARNINGS: &str = "Current earnings";

/// Balance sheet as of `to`, grouped by `section` (assets, liabilities, equity): leaf accounts
/// with a non-zero balance, the metal positions in money (`metal`) in their own sections, and the
/// unclosed result (income minus expenses, plus the net metal value) as equity. `total_assets`
/// equals `total_liabilities_equity`.
pub fn balance_sheet(unit: &str, rows: &[AccRow], metal: Holding) -> Value {
    let mut out = Vec::new();
    let (mut assets, mut liab, mut equity) = (0i128, 0i128, 0i128);
    for (kind, section) in [
        ("asset", "assets"),
        ("liability", "liabilities"),
        ("equity", "equity"),
    ] {
        for a in leaves(rows).filter(|a| a.kind == kind) {
            let b = a.balance();
            if b == 0 {
                continue;
            }
            match kind {
                "asset" => assets += b,
                "liability" => liab += b,
                _ => equity += b,
            }
            out.push(json!({ "section": section, "name": a.name, "amount": util::money(unit, b) }));
        }
        let valued: &[(&str, i128)] = match kind {
            "asset" => &[
                (GOLD_INVENTORY, metal.stock),
                (GOLD_DUE_FROM, metal.due_from),
            ],
            "liability" => &[(GOLD_DUE_TO, metal.due_to)],
            _ => &[(GOLD_CAPITAL, metal.capital)],
        };
        for (name, v) in valued.iter().filter(|(_, v)| *v != 0) {
            match kind {
                "asset" => assets += v,
                "liability" => liab += v,
                _ => equity += v,
            }
            out.push(json!({ "section": section, "name": name, "amount": util::money(unit, *v) }));
        }
    }
    let earnings: i128 = leaves(rows)
        .map(|a| match a.kind.as_str() {
            "income" => a.balance(),
            "expense" => -a.balance(),
            _ => 0,
        })
        .sum::<i128>()
        + metal.net();
    if earnings != 0 {
        equity += earnings;
        out.push(json!({
            "section": "equity", "name": CURRENT_EARNINGS, "amount": util::money(unit, earnings)
        }));
    }
    json!({
        "columns": [
            col("section", "section", "enum"),
            col("name", "account", "text"),
            col("amount", "amount", "money"),
        ],
        "rows": out,
        "totals": null,
        "total_assets": util::money(unit, assets),
        "total_liabilities": util::money(unit, liab),
        "total_equity": util::money(unit, equity),
        "total_liabilities_equity": util::money(unit, liab + equity),
        "chart": { "kind": "donut", "label_key": "name", "value_key": "amount" },
    })
}

/// Daybook: every entry dated in the range, in the order it was posted, with its amount.
async fn daybook(ctx: &Ctx, unit: &str, from: Date, to: Date) -> Result<Value> {
    let mut tx = sql::read_tx(ctx).await?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select to_char(e.posted_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') as t, \
                e.\"number\"::text as num, e.\"date\"::text as d, e.memo as memo, \
                sum(l.base_debit_minor)::text as n \
         from {l} l join {e} e on e.id = l.entry \
         where e.state in {states} and e.archived_at is null and l.archived_at is null \
           and e.\"date\" >= $1::date and e.\"date\" <= $2::date \
         group by e.id \
         order by e.posted_at, e.\"number\"",
        states = sql::COUNTED_STATES
    )))
    .bind(util::fmt_date(from))
    .bind(util::fmt_date(to))
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    let mut total = 0i128;
    let out: Vec<Value> = rows
        .iter()
        .map(|r| {
            let n: i128 = r
                .get::<Option<String>, _>("n")
                .and_then(|s| s.parse().ok())
                .unwrap_or(0);
            total += n;
            json!({
                "time": r.get::<Option<String>, _>("t"),
                "number": r.get::<Option<String>, _>("num"),
                "date": r.get::<String, _>("d"),
                "memo": r.get::<Option<String>, _>("memo").unwrap_or_default(),
                "amount": util::money(unit, n),
            })
        })
        .collect();
    Ok(json!({
        "columns": [
            col("time", "time", "datetime"),
            col("number", "number", "text"),
            col("date", "date", "date"),
            col("memo", "memo", "text"),
            col("amount", "amount", "money"),
        ],
        "rows": out,
        "totals": { "amount": util::money(unit, total) },
        "chart": null,
    }))
}

/// Cash flow: for each of the last [`CASH_FLOW_MONTHS`] months up to the month of `to`, money in
/// and out of the cash and bank accounts. Each entry counts once by its net effect on those
/// accounts, so a transfer between two of them moves nothing.
///
/// With `jalali` the months are Solar Hijri months (a Dey entry lands in Dey, not in the Gregorian
/// month that contains its first days); each row's `month` is the Gregorian date the month starts on.
async fn cash_flow(ctx: &Ctx, unit: &str, to: Date, jalali: bool) -> Result<Value> {
    let first = month_floor(to, 1 - i64::from(CASH_FLOW_MONTHS), jalali);
    let cash = cash_accounts(ctx).await?;
    let mut tx = sql::read_tx(ctx).await?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select e.\"date\"::text as m, \
                sum(l.base_debit_minor - l.base_credit_minor)::text as n \
         from {l} l join {e} e on e.id = l.entry \
         where l.account = any($1) and e.state in {states} \
           and e.archived_at is null and l.archived_at is null \
           and e.\"date\" >= $2::date and e.\"date\" <= $3::date \
         group by e.id, e.\"date\"",
        states = sql::COUNTED_STATES
    )))
    .bind(&cash)
    .bind(util::fmt_date(first))
    .bind(util::fmt_date(to))
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    let moves: Vec<(String, i128)> = rows
        .iter()
        .map(|r| {
            let n = r
                .get::<Option<String>, _>("n")
                .and_then(|s| s.parse().ok())
                .unwrap_or(0);
            let day = r.get::<String, _>("m");
            let bucket = util::parse_date(&day)
                .map(|d| util::fmt_date(month_floor(d, 0, jalali)))
                .unwrap_or(day);
            (bucket, n)
        })
        .collect();
    Ok(cash_flow_body(unit, first, &moves, jalali))
}

/// First day of the month `n` months from the one that holds `d`, in the Jalali or Gregorian calendar.
pub(crate) fn month_floor(d: Date, n: i64, jalali: bool) -> Date {
    if jalali {
        sarbast_posting::jalali::add_jalali_months(d, n)
    } else {
        util::add_months(d, i32::try_from(n).unwrap_or(0))
    }
}

/// The report body from `(month start, net cash effect of one entry)` pairs.
pub fn cash_flow_body(unit: &str, first: Date, moves: &[(String, i128)], jalali: bool) -> Value {
    let mut months: BTreeMap<String, (i128, i128)> = (0..CASH_FLOW_MONTHS)
        .map(|n| {
            (
                util::fmt_date(month_floor(first, i64::from(n), jalali)),
                (0, 0),
            )
        })
        .collect();
    for (m, n) in moves {
        if let Some(slot) = months.get_mut(m) {
            if *n > 0 {
                slot.0 += n;
            } else {
                slot.1 -= n;
            }
        }
    }
    let rows: Vec<Value> = months
        .into_iter()
        .map(|(m, (i, o))| {
            json!({
                "month": m,
                "inflow": util::money(unit, i),
                "outflow": util::money(unit, o),
                "net": util::money(unit, i - o),
            })
        })
        .collect();
    json!({
        "columns": [
            col("month", "month", "date"),
            col("inflow", "inflow", "money"),
            col("outflow", "outflow", "money"),
            col("net", "net", "money"),
        ],
        "rows": rows,
        "totals": null,
        "chart": { "kind": "line", "label_key": "month", "value_key": "net" },
    })
}

/// Accounts that hold money: the `cash` and `bank` system accounts and every account a money
/// cash account (drawer, bank) posts to.
async fn cash_accounts(ctx: &Ctx) -> Result<Vec<Uuid>> {
    let mut tx = sql::read_tx(ctx).await?;
    let a = sql::table(ctx, "ledger", "account")?;
    let c = sql::table(ctx, "money", "cash_account")?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select a.id from {a} a where a.archived_at is null \
           and (a.system_key in ('cash', 'bank') \
                or a.id in (select c.account from {c} c where c.archived_at is null))"
    )))
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    let ids: HashSet<Uuid> = rows.iter().map(|r| r.get("id")).collect();
    Ok(ids.into_iter().collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn acc(code: &str, kind: &str, d: i128, c: i128) -> AccRow {
        AccRow {
            id: Uuid::new_v4(),
            code: code.into(),
            name: code.into(),
            kind: kind.into(),
            parent: None,
            is_group: false,
            system_key: None,
            debit: d,
            credit: c,
        }
    }

    #[test]
    fn trial_balance_totals_agree() {
        let rows = vec![
            acc("1100", "asset", 500, 100),
            acc("4000", "income", 0, 400),
            acc("5000", "expense", 0, 0),
        ];
        let tb = trial_balance("IQD", &rows, Holding::default());
        assert_eq!(tb["rows"].as_array().unwrap().len(), 2);
        assert_eq!(tb["totals"]["debit"]["minor"], "400");
        assert_eq!(tb["totals"]["credit"]["minor"], "400");
    }

    #[test]
    fn profit_and_balance_sheet_carry_the_result() {
        let rows = vec![
            acc("1100", "asset", 1000, 300),
            acc("4000", "income", 0, 1000),
            acc("5000", "expense", 300, 0),
        ];
        let pl = profit_loss("IQD", &rows, 0);
        assert_eq!(pl["totals"]["amount"]["minor"], "700");
        let bs = balance_sheet("IQD", &rows, Holding::default());
        let r = bs["rows"].as_array().unwrap();
        assert_eq!(r.len(), 2);
        assert_eq!(r[1]["name"], CURRENT_EARNINGS);
        assert_eq!(r[1]["amount"]["minor"], "700");
        assert_eq!(r[0]["section"], "assets");
        assert_eq!(bs["total_assets"]["minor"], "700");
        assert_eq!(bs["total_liabilities_equity"]["minor"], "700");
    }

    #[test]
    fn gold_inventory_turns_purchases_into_cost_of_sales() {
        // sales 1000, gold purchases expensed 800, 300 of cost still on hand: result 500, not 200
        let rows = vec![
            acc("1100", "asset", 200, 0),
            acc("4000", "income", 0, 1000),
            acc("5002", "expense", 800, 0),
        ];
        let pl = profit_loss("IRR", &rows, 300);
        assert_eq!(pl["totals"]["amount"]["minor"], "500");
        let r = pl["rows"].as_array().unwrap();
        assert_eq!(r[2]["name"], GOLD_INVENTORY_CHANGE);
        let on_hand = Holding {
            stock: 300,
            ..Default::default()
        };
        let bs = balance_sheet("IRR", &rows, on_hand);
        assert_eq!(bs["total_assets"]["minor"], "500");
        assert_eq!(bs["total_liabilities_equity"]["minor"], "500");
        let tb = trial_balance("IRR", &rows, on_hand);
        assert_eq!(
            tb["totals"]["debit"]["minor"],
            tb["totals"]["credit"]["minor"]
        );
        assert_eq!(tb["rows"].as_array().unwrap().len(), 5);
    }

    #[test]
    fn metal_owed_and_opening_metal_are_not_profit() {
        // 700 on hand: 400 of it owed to a supplier, 300 the shop started with; 50 lent out from it
        let metal = Holding {
            stock: 650,
            due_from: 50,
            due_to: 400,
            capital: 300,
        };
        assert_eq!(metal.net(), 0);
        let bs = balance_sheet("IRR", &[], metal);
        assert_eq!(bs["total_assets"]["minor"], "700");
        assert_eq!(bs["total_liabilities"]["minor"], "400");
        assert_eq!(bs["total_equity"]["minor"], "300");
        let tb = trial_balance("IRR", &[], metal);
        assert_eq!(tb["totals"]["debit"]["minor"], "700");
        assert_eq!(tb["totals"]["credit"]["minor"], "700");
    }

    #[test]
    fn cash_flow_has_six_months_and_splits_signs() {
        let first = util::parse_date("2026-07-01").unwrap();
        let body = cash_flow_body(
            "IQD",
            first,
            &[
                ("2026-12-01".into(), 500),
                ("2026-12-01".into(), -200),
                ("2026-01-01".into(), 999),
            ],
            false,
        );
        let rows = body["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 6);
        assert_eq!(rows[5]["month"], "2026-12-01");
        assert_eq!(rows[5]["inflow"]["minor"], "500");
        assert_eq!(rows[5]["outflow"]["minor"], "200");
        assert_eq!(rows[5]["net"]["minor"], "300");
    }

    #[test]
    fn cash_flow_buckets_follow_the_jalali_months() {
        // 2026-12-22 starts 1405 Dey; the six buckets run Aban..Bahman (1405-07 to 1405-12 is not
        // reached: the window ends in the month of `to`)
        let first = month_floor(util::parse_date("2027-01-05").unwrap(), -5, true);
        let body = cash_flow_body(
            "IRR",
            first,
            &[("2026-12-22".into(), 700), ("2026-12-22".into(), -100)],
            true,
        );
        let rows = body["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 6);
        assert_eq!(rows[5]["month"], "2026-12-22");
        assert_eq!(rows[5]["inflow"]["minor"], "700");
        assert_eq!(rows[5]["outflow"]["minor"], "100");
        assert_eq!(rows[4]["month"], "2026-11-22");
    }

    #[test]
    fn replayed_gold_cost_of_sales_gives_the_same_profit_both_ways() {
        // FLOW-8.5: sales 1_200_000; gold bought 865_885 + 450_000 (expensed); 264_418 left on hand
        let rows = vec![
            acc("4000", "income", 0, 1_200_000),
            acc("5002", "expense", 1_315_885, 0),
        ];
        let pl = profit_loss("USD", &rows, 264_418);
        let cogs = inventory::cogs(0, 1_315_885, 264_418);
        assert_eq!(cogs, 1_051_467);
        assert_eq!(
            pl["totals"]["amount"]["minor"],
            (1_200_000 - cogs).to_string()
        );
    }
}
