//! What the Sales & Inventory edition adds to the ledger reports: a profit and loss with
//! subtotals, a comparison and a second currency; a day book whose rows open their documents;
//! account balances per currency; expenses by month. Companies of other editions keep the plain
//! reports of [`crate::reports`].

use std::collections::{BTreeMap, HashMap};

use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;
use time::Date;
use uuid::Uuid;

use sarbast_posting::{Code, fx, keys, sql, st};

use crate::accounts::{
    AccRow, invoice_doc_type, operating_sums, payment_doc_type, source_doc_type,
};
use crate::util;

/// Is this company on the Sales & Inventory edition?
pub async fn on(ctx: &Ctx) -> Result<bool> {
    Ok(sarbast_posting::modules::edition_profile(ctx).await? == "inventory")
}

/// Row names the UI translates.
pub const NET_SALES: &str = "Net sales";
pub const GROSS_PROFIT: &str = "Gross profit";
pub const TOTAL_EXPENSES: &str = "Total expenses";
pub const NET_PROFIT: &str = "Net profit";
pub const PURCHASED: &str = "Goods bought in this period";

fn col(key: &str, label: &str, kind: &str) -> Value {
    json!({ "key": key, "label": label, "kind": kind })
}

fn number(row: &sqlx::postgres::PgRow, col: &str) -> i128 {
    row.get::<Option<String>, _>(col)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0)
}

/// The second currency of the company and how base amounts become it.
struct Second {
    code: String,
    scale: u32,
    base_scale: u32,
    rates: Vec<Value>,
}

impl Second {
    /// None when the company has no second currency.
    async fn read(ctx: &Ctx, base: &str) -> Result<Option<Self>> {
        let company = st::list(ctx, "setup", "company", None, &[], 1).await?;
        let Some(preset) = company
            .first()
            .and_then(|c| st::str_of(c, "country_profile"))
        else {
            return Ok(None);
        };
        let profile =
            st::find_one(ctx, "setup", "country_profile", json!({ "code": preset })).await?;
        let code = profile
            .as_ref()
            .and_then(|p| p.get("data")?.get("second_currency")?.as_str())
            .unwrap_or("")
            .to_string();
        if code.is_empty() || code == base {
            return Ok(None);
        }
        let units = st::list_all(ctx, "ledger", "unit", None, &["code"]).await?;
        let scale = |c: &str| {
            units
                .iter()
                .find(|u| st::str_of(u, "code") == Some(c))
                .map(|u| u32::try_from(st::minor_of(u, "scale")).unwrap_or(0))
        };
        let Some(s) = scale(&code) else {
            return Ok(None);
        };
        Ok(Some(Self {
            scale: s,
            base_scale: scale(base).unwrap_or(0),
            rates: fx::rate_rows(ctx).await?,
            code,
        }))
    }

    /// `base` minor units at the document's own rate, else at the rate in force on `date`.
    fn value(&self, base: i128, own: Option<&str>, date: &str) -> Option<i128> {
        let rate = own
            .and_then(|r| r.parse::<Decimal>().ok())
            .filter(|r| *r > Decimal::ZERO)
            .or_else(|| fx::rate_on(&self.rates, &self.code, date))?;
        let major = Decimal::try_from_i128_with_scale(base, self.base_scale).ok()?;
        major
            .checked_div(rate)?
            .checked_mul(Decimal::from(10i64.checked_pow(self.scale)?))?
            .round()
            .to_i128()
    }
}

/// Income minus expense of every account over `[from, to]` in the second currency, and whether
/// some amount had no rate. Signs are those of [`AccRow::balance`].
async fn second_by_account(
    ctx: &Ctx,
    second: &Second,
    from: &str,
    to: &str,
) -> Result<(HashMap<Uuid, i128>, bool)> {
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let a = sql::table(ctx, "ledger", "account")?;
    let mut tx = sql::read_tx(ctx).await?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select l.account as account, e.\"date\"::text as d, lu.code = $3 as native, \
                case when du.code = $3 then e.rate end as rate, \
                sum(case when a.type::text = 'income' then l.credit_minor - l.debit_minor \
                         else l.debit_minor - l.credit_minor end)::text as own, \
                sum(case when a.type::text = 'income' then l.base_credit_minor - l.base_debit_minor \
                         else l.base_debit_minor - l.base_credit_minor end)::text as n \
         from {l} l join {e} e on e.id = l.entry join {a} a on a.id = l.account \
         join {u} lu on lu.id = l.unit left join {u} du on du.id = e.doc_unit \
         where e.state in {states} and e.archived_at is null and l.archived_at is null \
           and a.type::text in ('income', 'expense') \
           and e.\"date\" >= $1::date and e.\"date\" <= $2::date \
           and e.purpose is distinct from 'closing' and not exists ( \
                 select 1 from {e} o where o.id = e.reverses and o.purpose = 'closing') \
         group by 1, 2, 3, 4",
        states = sql::COUNTED_STATES
    )))
    .bind(from)
    .bind(to)
    .bind(&second.code)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    let (mut out, mut missing): (HashMap<Uuid, i128>, bool) = Default::default();
    for r in &rows {
        let v = if r.get::<bool, _>("native") {
            Some(number(r, "own"))
        } else {
            second.value(
                number(r, "n"),
                r.get::<Option<String>, _>("rate").as_deref(),
                &r.get::<String, _>("d"),
            )
        };
        match v {
            Some(v) => *out.entry(r.get("account")).or_insert(0) += v,
            None => missing = true,
        }
    }
    Ok((out, missing))
}

/// Posted purchases less purchase returns: in the base unit and in the second currency.
async fn purchased(
    ctx: &Ctx,
    second: Option<&Second>,
    from: &str,
    to: &str,
) -> Result<(i128, i128)> {
    let i = sql::table(ctx, "trade", "invoice")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let mut tx = sql::read_tx(ctx).await?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select i.\"date\"::text as d, case when du.code = $3 then i.rate end as rate, \
                sum(case when i.kind::text = 'purchase' then i.total_minor else -i.total_minor end)::text as n \
         from {i} i left join {u} du on du.id = i.doc_unit \
         where i.state = 'posted' and i.archived_at is null \
           and i.kind::text in ('purchase', 'purchase_return') \
           and i.\"date\" >= $1::date and i.\"date\" <= $2::date \
         group by 1, 2"
    )))
    .bind(from)
    .bind(to)
    .bind(second.map(|s| s.code.as_str()).unwrap_or(""))
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    let (mut base, mut other) = (0i128, 0i128);
    for r in &rows {
        let n = number(r, "n");
        base += n;
        if let Some(s) = second {
            other += s
                .value(
                    n,
                    r.get::<Option<String>, _>("rate").as_deref(),
                    &r.get::<String, _>("d"),
                )
                .unwrap_or(0);
        }
    }
    Ok((base, other))
}

/// Sale lines of goods that left the stock at no cost: profit is too high by their cost.
pub async fn sold_without_cost(ctx: &Ctx, from: &str, to: &str) -> Result<i64> {
    let m = sql::table(ctx, "stock", "stock_move")?;
    let i = sql::table(ctx, "trade", "invoice")?;
    let mut tx = sql::read_tx(ctx).await?;
    let row = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select count(*) as n from {m} m join {i} i on i.id::text = split_part(m.source_id, ':', 1) \
         where m.source_kind = 'trade.invoice' and m.direction::text = 'out' \
           and m.unit_cost_minor = 0 and m.state::text = 'posted' and m.archived_at is null \
           and i.kind::text = 'sale' and i.state::text = 'posted' and i.archived_at is null \
           and i.\"date\" >= $1::date and i.\"date\" <= $2::date"
    )))
    .bind(from)
    .bind(to)
    .fetch_one(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(row.get("n"))
}

/// One period's figures: the accounts, the same in the second currency, and the purchases.
struct Books {
    rows: Vec<AccRow>,
    second: HashMap<Uuid, i128>,
    bought: (i128, i128),
    missing: bool,
}

impl Books {
    async fn read(ctx: &Ctx, second: Option<&Second>, from: &str, to: &str) -> Result<Self> {
        let rows = operating_sums(ctx, Some(from), Some(to)).await?;
        let (by_account, missing) = match second {
            Some(s) => second_by_account(ctx, s, from, to).await?,
            None => Default::default(),
        };
        Ok(Self {
            rows,
            second: by_account,
            bought: purchased(ctx, second, from, to).await?,
            missing,
        })
    }
}

/// The part of the statement an account belongs to.
fn part(a: &AccRow) -> u8 {
    match a.system_key.as_deref() {
        Some(keys::SALES | keys::SALES_RETURNS) => 0,
        Some(keys::COGS) => 1,
        _ if a.kind == "expense" => 2,
        _ => 3,
    }
}

/// Profit and loss with net sales, cost of goods sold, gross profit, expenses by account, other
/// income (currency gain or loss) and net profit; purchases for information. `previous` is the
/// period of the same length just before.
pub async fn profit_loss(ctx: &Ctx, unit: &str, from: Date, to: Date) -> Result<Value> {
    let days = (to - from).whole_days() + 1;
    let prev_to = from.previous_day().unwrap_or(from);
    let prev_from = from
        .checked_sub(time::Duration::days(days))
        .unwrap_or(prev_to);
    let (f, t) = (util::fmt_date(from), util::fmt_date(to));
    let (pf, pt) = (util::fmt_date(prev_from), util::fmt_date(prev_to));
    let second = Second::read(ctx, unit).await?;
    let now = Books::read(ctx, second.as_ref(), &f, &t).await?;
    let before = Books::read(ctx, second.as_ref(), &pf, &pt).await?;
    let prev: HashMap<Uuid, i128> = before.rows.iter().map(|r| (r.id, r.balance())).collect();

    // (amount, previous, second); expenses count against the profit
    type Sum = (i128, i128, i128);
    let add = |a: Sum, b: Sum| (a.0 + b.0, a.1 + b.1, a.2 + b.2);
    let mut lines: [Vec<(&AccRow, Sum)>; 4] = Default::default();
    for a in now.rows.iter().filter(|a| !a.is_group) {
        if a.kind != "income" && a.kind != "expense" {
            continue;
        }
        let sign = if a.kind == "income" { 1 } else { -1 };
        let sum = (
            sign * a.balance(),
            sign * prev.get(&a.id).copied().unwrap_or(0),
            sign * now.second.get(&a.id).copied().unwrap_or(0),
        );
        if sum != (0, 0, 0) {
            lines[usize::from(part(a))].push((a, sum));
        }
    }
    let total = |i: usize| lines[i].iter().fold((0, 0, 0), |s, (_, v)| add(s, *v));
    let sales = total(0);
    let gross = add(sales, total(1));
    let spent = total(2);
    let net = add(add(gross, spent), total(3));

    let share = |v: i128| -> String {
        if sales.0 <= 0 {
            return String::new();
        }
        (Decimal::from_i128_with_scale(v, 0) * Decimal::from(100)
            / Decimal::from_i128_with_scale(sales.0, 0))
        .round_dp(1)
        .normalize()
        .to_string()
    };
    let row = |name: &str, v: Sum, style: &str, pct: String, account: Option<Uuid>, open: &str| {
        let mut r = json!({
            "name": name, "amount": util::money(unit, v.0), "pct": pct,
            "previous": util::money(unit, v.1), "style": style,
            "account_id": account.map(|a| a.to_string()).unwrap_or_default(),
            "open": open,
        });
        if let Some(s) = &second {
            r["second"] = util::money(&s.code, v.2);
        }
        r
    };
    let mut out = Vec::new();
    let detail = |out: &mut Vec<Value>, i: usize| {
        // under cost of goods sold and expenses a cost reads as a positive figure, like its total
        let sign = if i == 1 || i == 2 { -1 } else { 1 };
        for (a, v) in &lines[i] {
            let v = (sign * v.0, sign * v.1, sign * v.2);
            out.push(row(&a.name, v, "line", String::new(), Some(a.id), ""));
        }
    };
    detail(&mut out, 0);
    out.push(row(
        NET_SALES,
        sales,
        "sum",
        String::new(),
        None,
        "sales_by_item",
    ));
    detail(&mut out, 1);
    out.push(row(
        GROSS_PROFIT,
        gross,
        "sum",
        share(gross.0),
        None,
        "sales_by_item",
    ));
    detail(&mut out, 2);
    // spent is negative here: the subtotal reads as the amount spent
    let cost = (-spent.0, -spent.1, -spent.2);
    out.push(row(
        TOTAL_EXPENSES,
        cost,
        "sum",
        String::new(),
        None,
        "expenses_by_category",
    ));
    detail(&mut out, 3);
    out.push(row(NET_PROFIT, net, "total", share(net.0), None, ""));
    out.push(row(
        PURCHASED,
        (now.bought.0, before.bought.0, now.bought.1),
        "info",
        String::new(),
        None,
        "purchases_by_supplier",
    ));

    let mut columns = vec![
        col("name", "account", "text"),
        col("amount", "amount", "money"),
        col("pct", "of_sales", "pct"),
        col("previous", "previous", "money"),
    ];
    if second.is_some() {
        columns.push(col("second", "second_currency", "money"));
    }
    Ok(json!({
        "columns": columns,
        "rows": out,
        "totals": null,
        "chart": null,
        "compared": { "from": pf, "to": pt },
        "cost_missing": sold_without_cost(ctx, &f, &t).await?,
        "rate_missing": now.missing || before.missing,
    }))
}

/// What purchases put into stock less what went back, in the base unit and in the second currency.
async fn stocked(ctx: &Ctx, second: Option<&Second>, from: &str, to: &str) -> Result<(i128, i128)> {
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let a = sql::table(ctx, "ledger", "account")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let i = sql::table(ctx, "trade", "invoice")?;
    let mut tx = sql::read_tx(ctx).await?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select e.\"date\"::text as d, case when du.code = $3 then e.rate end as rate, \
                sum(l.base_debit_minor - l.base_credit_minor)::text as n \
         from {i} i join {e} e on e.id = i.journal_entry join {l} l on l.entry = e.id \
         join {a} a on a.id = l.account left join {u} du on du.id = e.doc_unit \
         where i.state = 'posted' and i.archived_at is null and l.archived_at is null \
           and i.kind::text in ('purchase', 'purchase_return') and a.system_key = $4 \
           and e.state in {states} and e.archived_at is null \
           and e.\"date\" >= $1::date and e.\"date\" <= $2::date \
         group by 1, 2",
        states = sql::COUNTED_STATES
    )))
    .bind(from)
    .bind(to)
    .bind(second.map(|s| s.code.as_str()).unwrap_or(""))
    .bind(keys::INVENTORY)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    let mut out = (0i128, 0i128);
    for r in &rows {
        let n = number(r, "n");
        out.0 += n;
        if let Some(s) = second {
            let rate = r.get::<Option<String>, _>("rate");
            out.1 += s
                .value(n, rate.as_deref(), &r.get::<String, _>("d"))
                .unwrap_or(0);
        }
    }
    Ok(out)
}

/// `sb_ledger.profit.simple` `{from, to}` -> `{currencies, rows: [{key, amounts}], missing_cost}`:
/// the profit of a period on one short page. The net agrees with the profit and loss report. The
/// second currency is left out when some amount has no rate, so no sum is ever short.
pub async fn profit_simple(ctx: &Ctx, input: &Value) -> Result<Value> {
    let day = |k: &str| {
        input
            .get(k)
            .and_then(Value::as_str)
            .and_then(util::parse_date)
            .map(util::fmt_date)
            .ok_or_else(|| Code::Validation.with("a date is needed", &[("field", k.to_string())]))
    };
    let (from, to) = (day("from")?, day("to")?);
    let unit = util::base_unit(ctx).await?;
    let second = Second::read(ctx, &unit).await?;
    let (by_account, missing) = match &second {
        Some(s) => second_by_account(ctx, s, &from, &to).await?,
        None => Default::default(),
    };
    let second = second.filter(|_| !missing);

    // sales, cost of goods, purchases without stock, expenses, exchange, other income
    let mut sums = [(0i128, 0i128); 6];
    for a in operating_sums(ctx, Some(&from), Some(&to)).await? {
        if a.is_group || (a.kind != "income" && a.kind != "expense") {
            continue;
        }
        let i: usize = match a.system_key.as_deref() {
            Some(keys::SALES | keys::SALES_RETURNS) => 0,
            Some(keys::COGS) => 1,
            Some(keys::PURCHASES) => 2,
            Some(keys::FX_GAIN_LOSS) => 4,
            _ if a.kind == "expense" => 3,
            _ => 5,
        };
        // rows 1 to 3 read as costs, the others as income
        let sign = if (a.kind == "expense") == (1..=3).contains(&i) {
            1
        } else {
            -1
        };
        sums[i].0 += sign * a.balance();
        sums[i].1 += sign * by_account.get(&a.id).copied().unwrap_or(0);
    }
    let [sales, cogs, loose, spent, fx, other] = sums;
    let net =
        |f: fn((i128, i128)) -> i128| f(sales) - f(cogs) - f(loose) - f(spent) + f(fx) + f(other);
    let bought = stocked(ctx, second.as_ref(), &from, &to).await?;
    let mut rows = Vec::new();
    for (key, v) in [
        ("sales", sales),
        ("purchases_in", bought),
        ("cogs", cogs),
        ("purchases_no_stock", loose),
        ("expenses", spent),
        ("fx", fx),
        ("other_income", other),
        ("net", (net(|v| v.0), net(|v| v.1))),
    ] {
        // most shops have none
        if key == "other_income" && v == (0, 0) {
            continue;
        }
        let mut amounts = vec![util::money(&unit, v.0)];
        if let Some(s) = &second {
            amounts.push(util::money(&s.code, v.1));
        }
        rows.push(json!({ "key": key, "amounts": amounts }));
    }
    let mut currencies = vec![unit];
    currencies.extend(second.map(|s| s.code));
    Ok(json!({
        "currencies": currencies,
        "rows": rows,
        "missing_cost": sold_without_cost(ctx, &from, &to).await? > 0,
    }))
}

/// The day book: one row per entry with the kind of its document, its number, the party and the
/// amount; `doc_id` and `doc_type` say what the row opens.
pub async fn daybook(ctx: &Ctx, unit: &str, from: Date, to: Date) -> Result<Value> {
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let i = sql::table(ctx, "trade", "invoice")?;
    let m = sql::table(ctx, "money", "payment")?;
    let p = sql::table(ctx, "party", "party")?;
    let a = sql::table(ctx, "ledger", "account")?;
    let mut tx = sql::read_tx(ctx).await?;
    // the exchange clearing lines of a foreign amount are not money of the entry
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select e.id as entry, e.\"date\"::text as d, coalesce(e.number, '') as number, \
                coalesce(e.memo, '') as memo, coalesce(e.source_kind, '') as source_kind, \
                coalesce(e.purpose, '') as purpose, \
                i.id as inv_id, i.kind::text as inv_kind, i.number as inv_no, \
                y.id as pay_id, y.kind::text as pay_kind, y.number as pay_no, \
                coalesce(ip.name, yp.name, s.party, '') as party, s.n::text as n \
         from {e} e \
         join (select l.entry, coalesce(sum(l.base_debit_minor) \
                      filter (where a.system_key is distinct from $3), 0) as n, max(p.name) as party \
               from {l} l join {e} x on x.id = l.entry join {a} a on a.id = l.account \
               left join {p} p on p.id = l.party \
               where l.archived_at is null and x.\"date\" >= $1::date and x.\"date\" <= $2::date \
               group by l.entry) s on s.entry = e.id \
         left join {i} i on i.journal_entry = e.id and i.archived_at is null and e.reverses is null \
         left join {m} y on y.journal_entry = e.id and y.archived_at is null and e.reverses is null \
         left join {p} ip on ip.id = i.party left join {p} yp on yp.id = y.party \
         where e.state in {states} and e.archived_at is null \
         order by e.\"date\", e.posted_at, e.\"number\"",
        states = sql::COUNTED_STATES
    )))
    .bind(util::fmt_date(from))
    .bind(util::fmt_date(to))
    .bind(keys::FX_CLEARING)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    let mut total = 0i128;
    let out: Vec<Value> = rows
        .iter()
        .map(|r| {
            let n = number(r, "n");
            total += n;
            let inv: Option<String> = r.get("inv_kind");
            let pay: Option<String> = r.get("pay_kind");
            let (kind, no, id): (&str, String, Uuid) = match (inv, pay) {
                (Some(k), _) => (
                    invoice_doc_type(&k),
                    r.get::<Option<String>, _>("inv_no").unwrap_or_default(),
                    r.get("inv_id"),
                ),
                (_, Some(k)) => (
                    payment_doc_type(&k),
                    r.get::<Option<String>, _>("pay_no").unwrap_or_default(),
                    r.get("pay_id"),
                ),
                _ => (
                    source_doc_type(
                        r.get::<String, _>("source_kind").as_str(),
                        r.get::<String, _>("purpose").as_str(),
                    ),
                    r.get::<String, _>("number"),
                    r.get("entry"),
                ),
            };
            json!({
                "date": r.get::<String, _>("d"),
                "kind": kind,
                "number": no,
                "party": r.get::<String, _>("party"),
                "memo": r.get::<String, _>("memo"),
                "amount": util::money(unit, n),
                "doc_type": kind,
                "doc_id": id,
            })
        })
        .collect();
    Ok(json!({
        "columns": [
            col("date", "date", "date"),
            col("kind", "kind", "enum"),
            col("number", "number", "text"),
            col("party", "party", "text"),
            col("memo", "memo", "text"),
            col("amount", "amount", "money"),
        ],
        "rows": out,
        "totals": { "amount": util::money(unit, total) },
        "chart": null,
    }))
}

/// Every account balance as of `to`, currency by currency, with a total per currency. The amount
/// is in the account's natural sign; `base` is its value in the company currency.
pub async fn account_balances(ctx: &Ctx, base: &str, to: Date) -> Result<Value> {
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let a = sql::table(ctx, "ledger", "account")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let mut tx = sql::read_tx(ctx).await?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select a.id as account, coalesce(a.code, '') as code, a.name as name, a.type::text as kind, \
                u.code as unit, sum(l.debit_minor - l.credit_minor)::text as n, \
                sum(l.base_debit_minor - l.base_credit_minor)::text as b \
         from {l} l join {e} e on e.id = l.entry join {a} a on a.id = l.account \
         join {u} u on u.id = l.unit \
         where e.state in {states} and e.archived_at is null and l.archived_at is null \
           and e.\"date\" <= $1::date and a.type::text in ('asset', 'liability') \
           and coalesce(a.system_key, '') <> $2 \
         group by a.id, u.code \
         having sum(l.debit_minor - l.credit_minor) <> 0 \
         order by (u.code <> $3), u.code, a.type::text, a.code",
        states = sql::COUNTED_STATES
    )))
    .bind(util::fmt_date(to))
    .bind(keys::FX_CLEARING)
    .bind(base)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    // per currency: what the shop has (assets) less what it owes (liabilities)
    let mut totals: BTreeMap<String, (i128, i128)> = BTreeMap::new();
    let mut out = Vec::new();
    let mut base_total = 0i128;
    let mut last = String::new();
    let flush = |out: &mut Vec<Value>, code: &str, t: &BTreeMap<String, (i128, i128)>| {
        if let Some((n, b)) = t.get(code) {
            out.push(json!({
                "currency": code, "name": "", "style": "sum",
                "balance": util::money(code, *n), "base": util::money(base, *b),
            }));
        }
    };
    for r in &rows {
        let code: String = r.get("unit");
        if !last.is_empty() && last != code {
            flush(&mut out, &last, &totals);
        }
        last.clone_from(&code);
        let (n, b) = (number(r, "n"), number(r, "b"));
        let t = totals.entry(code.clone()).or_default();
        t.0 += n;
        t.1 += b;
        base_total += b;
        let sign = if r.get::<String, _>("kind") == "asset" {
            1
        } else {
            -1
        };
        out.push(json!({
            "currency": code,
            "name": r.get::<String, _>("name"),
            "kind": r.get::<String, _>("kind"),
            "balance": util::money(&code, sign * n),
            "base": util::money(base, sign * b),
            "account_id": r.get::<Uuid, _>("account"),
        }));
    }
    flush(&mut out, &last, &totals);
    Ok(json!({
        "columns": [
            col("currency", "currency", "text"),
            col("name", "account", "text"),
            col("kind", "type", "enum"),
            col("balance", "balance", "money"),
            col("base", "base_value", "money"),
        ],
        "rows": out,
        "totals": { "base": util::money(base, base_total) },
        "chart": null,
    }))
}

/// Expense accounts month by month (cost of goods sold is not an expense category).
pub async fn expenses(ctx: &Ctx, unit: &str, from: Date, to: Date, jalali: bool) -> Result<Value> {
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let a = sql::table(ctx, "ledger", "account")?;
    let mut tx = sql::read_tx(ctx).await?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select a.id as account, a.name as name, e.\"date\"::text as d, \
                sum(l.base_debit_minor - l.base_credit_minor)::text as n \
         from {l} l join {e} e on e.id = l.entry join {a} a on a.id = l.account \
         where e.state in {states} and e.archived_at is null and l.archived_at is null \
           and a.type::text = 'expense' and coalesce(a.system_key, '') <> $3 \
           and e.\"date\" >= $1::date and e.\"date\" <= $2::date \
           and e.purpose is distinct from 'closing' \
         group by a.id, e.\"date\"",
        states = sql::COUNTED_STATES
    )))
    .bind(util::fmt_date(from))
    .bind(util::fmt_date(to))
    .bind(keys::COGS)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    let mut months: BTreeMap<(String, String, Uuid), i128> = BTreeMap::new();
    let mut total = 0i128;
    for r in &rows {
        let text: String = r.get("d");
        let Some(date) = util::parse_date(&text) else {
            continue;
        };
        let month = crate::reports::month_floor(date, 0, jalali);
        let n = number(r, "n");
        total += n;
        *months
            .entry((util::fmt_date(month), r.get("name"), r.get("account")))
            .or_insert(0) += n;
    }
    let out: Vec<Value> = months
        .into_iter()
        .filter(|(_, n)| *n != 0)
        .map(|((month, name, id), n)| {
            json!({ "month": month, "name": name, "amount": util::money(unit, n), "account_id": id })
        })
        .collect();
    Ok(json!({
        "columns": [
            col("month", "month", "date"),
            col("name", "account", "text"),
            col("amount", "amount", "money"),
        ],
        "rows": out,
        "totals": { "amount": util::money(unit, total) },
        "chart": { "kind": "bar", "label_key": "name", "value_key": "amount" },
    }))
}
