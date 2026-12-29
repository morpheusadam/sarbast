//! The graphical home of the Sales & Inventory edition (`sb_setup.dashboard.shop`).
//!
//! Everything is aggregated in SQL. Money is never added across currencies: figures are in the base
//! unit and other units come beside them. A caller only gets the figures their roles allow: a
//! block they may not see is left out of the answer, not hidden by the screen.

use std::collections::{BTreeMap, HashMap};

use serde_json::{Map, Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;
use sqlx::postgres::PgRow;
use time::{Date, Duration};

use sarbast_posting::jalali::{add_jalali_months, jalali_month_start};
use sarbast_posting::{Code, keys, sql};

use crate::util::{self, num};

/// Days a tile's sparkline covers.
const SPARK_DAYS: i64 = 14;
/// Fewest days the daily chart shows, however short the chosen period.
const SERIES_MIN_DAYS: i64 = 30;
/// Longest period still charted day by day.
const SERIES_MAX_DAYS: i64 = 62;
/// Days of the cash outlook, today included.
const OUTLOOK_DAYS: i64 = 14;
/// Months in the sales against expenses chart.
const MONTHS: i64 = 6;
/// Rows of each short list.
const TOP: usize = 5;

/// What the caller's roles let them see.
struct Can {
    sales: bool,
    cost: bool,
    /// Profit and expenses from the ledger.
    books: bool,
    money: bool,
    stock: bool,
}

impl Can {
    async fn of(ctx: &Ctx) -> Result<Can> {
        let p = &ctx.principal;
        let has = |roles: &[&str]| roles.iter().any(|r| p.has_role(r));
        let all =
            p.is_tenant_admin() || has(&["setup.manager", "setup.viewer", "ledger.accountant"]);
        let sales = all || has(&["trade.manager", "trade.viewer"]);
        // in Sales & Inventory the one cost rule answers; the whole ledger stays with those who
        // read everything
        let cost = sarbast_posting::shop_roles::sees_cost(ctx, all).await?;
        Ok(Can {
            sales,
            cost,
            books: cost && all,
            money: all || has(&["money.manager", "money.viewer"]),
            stock: sales || has(&["stock.manager", "stock.viewer"]),
        })
    }
}

/// The asked period, the period it is compared with and the calendar months are counted in.
struct Ask {
    from: Date,
    to: Date,
    prev_from: Date,
    prev_to: Date,
    jalali: bool,
}

impl Ask {
    fn read(input: &Value, today: Date) -> Result<Ask> {
        let day = |key: &str, or: Date| match input.get(key).and_then(Value::as_str) {
            None | Some("") => Ok(or),
            Some(s) => util::parse_date(s).ok_or_else(|| {
                Code::Validation.with(
                    format!("`{key}` must be a date"),
                    &[("field", key.to_string())],
                )
            }),
        };
        let jalali = input.get("calendar").and_then(Value::as_str) == Some("jalali");
        let to = day("to", today)?;
        let from = day("from", month_floor(to, 0, jalali))?;
        if from > to {
            return Err(Code::Validation.with("`from` is after `to`", &[("field", "from".into())]));
        }
        let length = to - from;
        let prev_to = day("prev_to", from - Duration::days(1))?;
        let prev_from = day("prev_from", prev_to - length)?;
        Ok(Ask {
            from,
            to,
            prev_from,
            prev_to,
            jalali,
        })
    }
}

/// First day of the calendar month `n` months from the one holding `d`.
fn month_floor(d: Date, n: i64, jalali: bool) -> Date {
    if jalali {
        add_jalali_months(jalali_month_start(d), n)
    } else {
        util::add_months(util::month_start(d), i32::try_from(n).unwrap_or(0))
    }
}

async fn fetch(ctx: &Ctx, query: String, binds: &[String]) -> Result<Vec<PgRow>> {
    let mut tx = sql::read_tx(ctx).await?;
    // The row filter by tenant hides the real row counts from the planner, which then walks a
    // big join one row at a time; these sums are read whole, so hash them.
    for set in [
        "set local enable_nestloop = off",
        "set local work_mem = '32MB'",
    ] {
        sqlx::query(set).execute(tx.conn()).await?;
    }
    let mut q = sqlx::query(sqlx::AssertSqlSafe(query));
    for b in binds {
        q = q.bind(b.as_str());
    }
    let rows = q.fetch_all(tx.conn()).await?;
    tx.commit().await?;
    Ok(rows)
}

fn text(r: &PgRow, col: &str) -> String {
    r.get::<Option<String>, _>(col).unwrap_or_default()
}

fn count(r: &PgRow, col: &str) -> i64 {
    r.get::<Option<i64>, _>(col).unwrap_or(0)
}

/// Amounts per day, summed over any range.
#[derive(Default)]
struct Days(BTreeMap<Date, i128>);

impl Days {
    fn add(&mut self, d: &str, n: i128) {
        if let Some(d) = util::parse_date(d) {
            *self.0.entry(d).or_default() += n;
        }
    }

    fn sum(&self, from: Date, to: Date) -> i128 {
        if from > to {
            return 0;
        }
        self.0.range(from..=to).map(|(_, n)| n).sum()
    }
}

struct Book {
    unit: String,
    today: Date,
}

impl Book {
    fn money(&self, n: i128) -> Value {
        util::money(&self.unit, n)
    }

    fn spark(&self, days: &Days) -> Value {
        (0..SPARK_DAYS)
            .map(|i| {
                let d = self.today - Duration::days(SPARK_DAYS - 1 - i);
                self.money(days.sum(d, d))
            })
            .collect()
    }
}

fn foreign(totals: &BTreeMap<String, i128>) -> Vec<Value> {
    totals
        .iter()
        .filter(|(_, n)| **n != 0)
        .map(|(u, n)| util::money(u, *n))
        .collect()
}

/// Posted sales less sale returns, before tax, per day: the figures of the daily sales report.
async fn sales_days(
    ctx: &Ctx,
    b: &Book,
    since: Date,
    until: Date,
    ask: &Ask,
) -> Result<(Days, i64, BTreeMap<String, i128>)> {
    let inv = sql::table(ctx, "trade", "invoice")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let rows = fetch(
        ctx,
        format!(
            "select i.\"date\"::text as d, coalesce(u.code, '') as unit, \
                    count(*) filter (where i.kind::text = 'sale') as c, \
                    sum((case when i.kind::text = 'sale' then 1 else -1 end) \
                        * (i.total_minor - i.tax_minor))::text as n \
             from {inv} i left join {u} u on u.id = i.unit \
             where i.state::text = 'posted' and i.archived_at is null \
               and i.kind::text in ('sale', 'sale_return') \
               and i.\"date\" >= $1::date and i.\"date\" <= $2::date \
             group by 1, 2"
        ),
        &[util::fmt_date(since), util::fmt_date(until)],
    )
    .await?;
    let (mut days, mut invoices, mut other) = (Days::default(), 0, BTreeMap::new());
    for r in &rows {
        let (d, unit, n) = (text(r, "d"), text(r, "unit"), num(r, "n"));
        let inside = util::parse_date(&d).is_some_and(|d| d >= ask.from && d <= ask.to);
        if inside {
            invoices += count(r, "c");
        }
        if unit.is_empty() || unit == b.unit {
            days.add(&d, n);
        } else if inside {
            *other.entry(unit).or_default() += n;
        }
    }
    Ok((days, invoices, other))
}

/// Profit and expenses per day, from the ledger: income less cost of goods, and the other
/// expense accounts.
struct Ledger {
    revenue: Days,
    cogs: Days,
    expenses: Days,
}

async fn ledger_days(ctx: &Ctx, since: Date, until: Date) -> Result<Ledger> {
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let a = sql::table(ctx, "ledger", "account")?;
    let rows = fetch(
        ctx,
        format!(
            "select x.\"date\"::text as d, \
                    case when a.\"type\"::text = 'income' then 'revenue' \
                         when a.system_key = 'cogs' then 'cogs' else 'expenses' end as k, \
                    sum(x.n)::text as n \
             from (select e.\"date\", l.account, \
                          sum(l.base_debit_minor - l.base_credit_minor) as n \
                     from {l} l join {e} e on e.id = l.entry \
                    where l.archived_at is null and e.state in {states} and e.archived_at is null \
                      and coalesce(e.purpose, '') <> 'closing' \
                      and e.\"date\" >= $1::date and e.\"date\" <= $2::date \
                    group by 1, 2) x \
             join {a} a on a.id = x.account \
             where a.\"type\"::text in ('income', 'expense') \
               and coalesce(a.system_key, '') <> 'fx_gain_loss' \
             group by 1, 2",
            states = sql::COUNTED_STATES
        ),
        &[util::fmt_date(since), util::fmt_date(until)],
    )
    .await?;
    let mut out = Ledger {
        revenue: Days::default(),
        cogs: Days::default(),
        expenses: Days::default(),
    };
    for r in &rows {
        let (d, n) = (text(r, "d"), num(r, "n"));
        match text(r, "k").as_str() {
            "revenue" => out.revenue.add(&d, -n),
            "cogs" => out.cogs.add(&d, n),
            _ => out.expenses.add(&d, n),
        }
    }
    Ok(out)
}

impl Ledger {
    fn profit(&self, from: Date, to: Date) -> i128 {
        self.revenue.sum(from, to) - self.cogs.sum(from, to)
    }

    fn profit_days(&self) -> Days {
        let mut out = Days(self.revenue.0.clone());
        for (d, n) in &self.cogs.0 {
            *out.0.entry(*d).or_default() -= n;
        }
        out
    }
}

/// Sold items in the period whose cost is unknown, so the profit is too high.
async fn missing_cost(ctx: &Ctx, ask: &Ask) -> Result<bool> {
    let il = sql::table(ctx, "trade", "invoice_line")?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let it = sql::table(ctx, "stock", "item")?;
    let rows = fetch(
        ctx,
        format!(
            "select exists (select 1 from {il} il join {inv} i on i.id = il.invoice \
               join {it} it on it.id = il.item \
               where i.state::text = 'posted' and i.kind::text = 'sale' and i.archived_at is null \
                 and il.archived_at is null and it.kind::text = 'goods' and it.track_stock \
                 and coalesce(it.cost_minor, 0) = 0 \
                 and i.\"date\" >= $1::date and i.\"date\" <= $2::date) as m"
        ),
        &[util::fmt_date(ask.from), util::fmt_date(ask.to)],
    )
    .await?;
    Ok(rows.first().is_some_and(|r| r.get::<bool, _>("m")))
}

/// Money received from people: the period, the one before, how it was paid, and per day.
async fn received(ctx: &Ctx, b: &Book, since: Date, ask: &Ask) -> Result<Value> {
    let pay = sql::table(ctx, "money", "payment")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let rows = fetch(
        ctx,
        format!(
            "select p.\"date\"::text as d, coalesce(u.code, '') as unit, \
                    coalesce(p.method::text, 'cash') as method, sum(p.amount_minor)::text as n \
             from {pay} p left join {u} u on u.id = p.unit \
             where p.kind::text = 'receipt' and p.state::text = 'posted' and p.archived_at is null \
               and p.\"date\" >= $1::date and p.\"date\" <= $2::date \
             group by 1, 2, 3"
        ),
        &[util::fmt_date(since), util::fmt_date(ask.to.max(b.today))],
    )
    .await?;
    let mut days = Days::default();
    let mut methods: BTreeMap<String, i128> = BTreeMap::new();
    let mut other: BTreeMap<String, i128> = BTreeMap::new();
    for r in &rows {
        let (d, unit, n) = (text(r, "d"), text(r, "unit"), num(r, "n"));
        let inside = util::parse_date(&d).is_some_and(|d| d >= ask.from && d <= ask.to);
        if unit.is_empty() || unit == b.unit {
            days.add(&d, n);
            if inside {
                *methods.entry(text(r, "method")).or_default() += n;
            }
        } else if inside {
            *other.entry(unit).or_default() += n;
        }
    }
    Ok(json!({
        "amount": b.money(days.sum(ask.from, ask.to)),
        "prev": b.money(days.sum(ask.prev_from, ask.prev_to)),
        "methods": methods
            .iter()
            .map(|(m, n)| json!({ "method": m, "amount": b.money(*n) }))
            .collect::<Vec<_>>(),
        "foreign": foreign(&other),
        "spark": b.spark(&days),
    }))
}

/// What all customers owe the shop and what the shop owes all suppliers, netted per contact and
/// currency the way the contact list shows them.
async fn balances(ctx: &Ctx, b: &Book) -> Result<(Value, Value)> {
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let a = sql::table(ctx, "ledger", "account")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let q = format!(
        "select coalesce(u.code, '') as unit, sum(greatest(x.n, 0))::text as owed, \
                sum(greatest(-x.n, 0))::text as owing \
         from (select l.party, l.unit, sum(l.debit_minor - l.credit_minor) as n \
               from {l} l join {e} e on e.id = l.entry join {a} a on a.id = l.account \
               where l.party is not null and l.archived_at is null and e.archived_at is null \
                 and e.state in {states} and a.system_key in ('ar', 'ap') \
               group by l.party, l.unit) x left join {u} u on u.id = x.unit \
         group by 1",
        states = sql::COUNTED_STATES
    );
    let rows = fetch(ctx, q, &[]).await?;
    let side = |column: &str| {
        let mut total = 0i128;
        let mut other: BTreeMap<String, i128> = BTreeMap::new();
        for r in &rows {
            let (unit, n) = (text(r, "unit"), num(r, column));
            if unit.is_empty() || unit == b.unit {
                total += n;
            } else if n != 0 {
                other.insert(unit, n);
            }
        }
        json!({ "amount": b.money(total), "foreign": foreign(&other) })
    };
    Ok((side("owed"), side("owing")))
}

/// Money that came into and went out of cash and bank in each of the chart's months: every
/// currency, at the base value frozen on the entry. An entry counts by what it changed in all money
/// accounts together, so a transfer or an exchange between two of them is neither; reversed entries,
/// opening balances and revaluations (no money moved) are left out.
async fn money_flow(ctx: &Ctx, b: &Book, ask: &Ask) -> Result<Value> {
    let ids = util::money_accounts(ctx, false).await?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let a = sql::table(ctx, "ledger", "account")?;
    let q = format!(
        "select e.\"date\"::text as d, sum(l.base_debit_minor - l.base_credit_minor)::text as n \
         from {l} l join {e} e on e.id = l.entry \
         where l.account = any($1) and e.state = 'posted' and e.reverses is null \
           and e.archived_at is null and l.archived_at is null and coalesce(e.source_kind, '') <> $4 \
           and e.\"date\" >= $2::date and e.\"date\" <= $3::date \
           and not exists (select 1 from {l} x join {a} a on a.id = x.account \
                           where x.entry = e.id and a.system_key = $5) \
         group by e.id, e.\"date\""
    );
    let first = month_floor(b.today, 1 - MONTHS, ask.jalali);
    let mut tx = sql::read_tx(ctx).await?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(q))
        .bind(&ids)
        .bind(util::fmt_date(first))
        .bind(util::fmt_date(b.today))
        .bind(sarbast_money::revalue::SOURCE)
        .bind(sarbast_posting::keys::OPENING_BALANCE)
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    let (mut into, mut out) = (Days::default(), Days::default());
    for r in &rows {
        let (d, n) = (text(r, "d"), num(r, "n"));
        if n > 0 {
            into.add(&d, n);
        } else {
            out.add(&d, -n);
        }
    }
    let months: Vec<Value> = (0..MONTHS)
        .map(|i| {
            let from = month_floor(b.today, i + 1 - MONTHS, ask.jalali);
            let to = (month_floor(from, 1, ask.jalali) - Duration::days(1)).min(b.today);
            json!({
                "from": util::fmt_date(from),
                "to": util::fmt_date(to),
                "in": b.money(into.sum(from, to)),
                "out": b.money(out.sum(from, to)),
            })
        })
        .collect();
    Ok(months.into())
}

/// Cash and bank now and at the end of each day, plus what is held in other currencies.
async fn cash(ctx: &Ctx, b: &Book, ask: &Ask) -> Result<(Value, i128)> {
    let ids = util::money_accounts(ctx, false).await?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let spark_from = b.today - Duration::days(SPARK_DAYS - 1);
    let q = format!(
        "select case when e.\"date\" < $2::date then null else e.\"date\"::text end as d, \
                coalesce(u.code, '') as unit, sum(l.debit_minor - l.credit_minor)::text as n \
         from {l} l join {e} e on e.id = l.entry left join {u} u on u.id = l.unit \
         where l.account = any($1) and e.state in {states} and e.archived_at is null \
           and l.archived_at is null and e.\"date\" <= $3::date \
         group by 1, 2",
        states = sql::COUNTED_STATES
    );
    let mut tx = sql::read_tx(ctx).await?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(q))
        .bind(&ids)
        .bind(util::fmt_date(spark_from.min(ask.from)))
        .bind(util::fmt_date(b.today))
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    let mut before = 0i128;
    let mut days = Days::default();
    let mut other: BTreeMap<String, i128> = BTreeMap::new();
    for r in &rows {
        let (unit, n) = (text(r, "unit"), num(r, "n"));
        if !unit.is_empty() && unit != b.unit {
            *other.entry(unit).or_default() += n;
        } else {
            match r.get::<Option<String>, _>("d") {
                Some(d) => days.add(&d, n),
                None => before += n,
            }
        }
    }
    let at = |d: Date| before + days.0.range(..=d).map(|(_, n)| n).sum::<i128>();
    let now = at(b.today);
    let spark: Vec<Value> = (0..SPARK_DAYS)
        .map(|i| b.money(at(spark_from + Duration::days(i))))
        .collect();
    Ok((
        json!({
            "amount": b.money(now),
            "start": b.money(at(ask.from - Duration::days(1))),
            "foreign": foreign(&other),
            "spark": spark,
        }),
        now,
    ))
}

/// Cheques still open, by when they fall due: overdue, today, the next seven days.
async fn cheques(ctx: &Ctx, b: &Book) -> Result<Value> {
    let ch = sql::table(ctx, "money", "cheque")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let rows = fetch(
        ctx,
        format!(
            "select c.direction::text as dir, \
                    case when c.due_date < $1::date then 'overdue' \
                         when c.due_date = $1::date then 'today' else 'week' end as k, \
                    count(*) as c, \
                    coalesce(sum(c.amount_minor) filter (where u.code is null or u.code = $3), 0)::text as n \
             from {ch} c left join {u} u on u.id = c.unit \
             where c.archived_at is null and c.due_date <= $2::date \
               and ((c.direction::text = 'received' and c.status::text in ('on_hand', 'deposited')) \
                 or (c.direction::text = 'issued' and c.status::text = 'issued')) \
             group by 1, 2"
        ),
        &[
            util::fmt_date(b.today),
            util::fmt_date(b.today + Duration::days(7)),
            b.unit.clone(),
        ],
    )
    .await?;
    let side = |dir: &str| {
        let mut out = Map::new();
        for k in ["overdue", "today", "week"] {
            let hit = rows
                .iter()
                .find(|r| text(r, "dir") == dir && text(r, "k") == k);
            out.insert(
                k.into(),
                json!({
                    "count": hit.map_or(0, |r| count(r, "c")),
                    "amount": b.money(hit.map_or(0, |r| num(r, "n"))),
                }),
            );
        }
        Value::Object(out)
    };
    Ok(json!({ "received": side("received"), "issued": side("issued") }))
}

/// A part of what is still owed: the debts of one party and unit falling due on one day.
struct Debt {
    party: String,
    name: String,
    unit: String,
    due: Date,
    /// From invoices dated inside the asked period.
    inside: bool,
    n: i128,
    count: i64,
}

/// What is still owed on one side (`sale`: by customers, `purchase`: to suppliers). The ledger
/// balance of each party and unit is the truth, so returns and money paid on account come off.
/// A return comes off its own invoice; what is left of the balance is laid on the open invoices and on the debts that have no invoice (opening balances,
/// journals), newest due day first: credits settle the oldest debts.
async fn owed(ctx: &Ctx, b: &Book, kind: &str, ask: &Ask) -> Result<Vec<Debt>> {
    let jl = sql::table(ctx, "ledger", "journal_line")?;
    let je = sql::table(ctx, "ledger", "journal_entry")?;
    let acc = sql::table(ctx, "ledger", "account")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let pay = sql::table(ctx, "money", "payment")?;
    let pt = sql::table(ctx, "party", "party")?;
    let (key, sign) = if kind == "sale" {
        (keys::AR, "1")
    } else {
        (keys::AP, "-1")
    };
    let rows = fetch(
        ctx,
        format!(
            "with line as ( \
               select l.party, u.code::text as unit, e.id as entry, e.reverses, \
                      coalesce(l.value_date, e.\"date\") as day, \
                      split_part(coalesce(e.source_id, ''), ':', 1) as src, \
                      (l.debit_minor - l.credit_minor) * {sign} as n \
               from {jl} l join {je} e on e.id = l.entry join {acc} a on a.id = l.account \
               join {u} u on u.id = l.unit \
               where l.party is not null and l.archived_at is null and e.archived_at is null \
                 and e.state in {states} and a.system_key = $2), \
             bal as ( \
               select party, unit, sum(n) as bal from line group by party, unit having sum(n) > 0), \
             back as ( \
               select return_of as id, sum(total_minor - coalesce(paid_minor, 0)) as base, \
                      sum(coalesce(doc_total_minor, 0) - coalesce(paid_doc_minor, 0)) as doc \
               from {inv} where kind::text = $1 || '_return' and state::text = 'posted' \
                 and archived_at is null and return_of is not null group by return_of), \
             item as ( \
               select i.party, coalesce(ou.code, iu.code, $3)::text as unit, \
                      coalesce(i.due_date, i.\"date\") as due, i.\"date\" as billed, i.id as id, \
                      case when i.owed_unit is null \
                           then i.total_minor - coalesce(i.paid_minor, 0) - coalesce(r.base, 0) \
                           else coalesce(i.doc_total_minor, 0) - coalesce(i.paid_doc_minor, 0) \
                                - coalesce(r.doc, 0) end as open \
               from {inv} i left join {u} ou on ou.id = i.owed_unit left join {u} iu on iu.id = i.unit \
               left join back r on r.id = i.id \
               where i.kind::text = $1 and i.state::text = 'posted' and i.archived_at is null \
                 and i.total_minor > coalesce(i.paid_minor, 0) \
               union all \
               select x.party, x.unit, x.day, null, x.entry, x.n from line x \
               where x.n > 0 and x.reverses is null \
                 and not exists (select 1 from {je} m where m.reverses = x.entry and m.archived_at is null) \
                 and not exists (select 1 from {inv} i where i.id::text = x.src) \
                 and not exists (select 1 from {pay} p where p.id::text = x.src and p.invoice is not null)), \
             aged as ( \
               select t.*, sum(open) over (partition by party, unit order by due desc, id desc) \
                           - open as newer \
               from item t where open > 0) \
             select a.party::text as id, p.name, a.unit, a.due::text as due, \
                    coalesce(a.billed between $4::date and $5::date, false) as inside, \
                    sum(least(a.open, b.bal - a.newer))::text as n, count(*) as c \
             from aged a join bal b on b.party = a.party and b.unit = a.unit \
             left join {pt} p on p.id = a.party \
             where b.bal > a.newer group by 1, 2, 3, 4, 5",
            states = sql::COUNTED_STATES
        ),
        &[
            kind.to_string(),
            key.to_string(),
            b.unit.clone(),
            util::fmt_date(ask.from),
            util::fmt_date(ask.to),
        ],
    )
    .await?;
    Ok(rows
        .iter()
        .filter_map(|r| {
            Some(Debt {
                party: text(r, "id"),
                name: text(r, "name"),
                unit: text(r, "unit"),
                due: util::parse_date(&text(r, "due"))?,
                inside: r.get("inside"),
                n: num(r, "n"),
                count: count(r, "c"),
            })
        })
        .collect())
}

/// The debts due by `until` per party: overdue debts of customers, or bills to suppliers falling
/// due within a week. A debt kept in another currency stays in it.
fn unpaid(b: &Book, debts: &[Debt], until: Date) -> Value {
    let mut per: BTreeMap<(&str, &str), (&str, i128, Date)> = BTreeMap::new();
    let (mut total, mut invoices) = (0i128, 0i64);
    let mut other: BTreeMap<String, i128> = BTreeMap::new();
    for d in debts.iter().filter(|d| d.due <= until) {
        invoices += d.count;
        if d.unit == b.unit {
            total += d.n;
        } else {
            *other.entry(d.unit.clone()).or_default() += d.n;
        }
        let p = per
            .entry((&d.party, &d.unit))
            .or_insert((&d.name, 0, d.due));
        p.1 += d.n;
        p.2 = p.2.min(d.due);
    }
    // the largest first among those shown, base currency before the others
    let mut top: Vec<_> = per.into_iter().collect();
    top.sort_by(|((_, au), a), ((_, bu), c)| {
        (*au != b.unit, -a.1, a.0).cmp(&(*bu != b.unit, -c.1, c.0))
    });
    json!({
        "count": invoices,
        "amount": b.money(total),
        "foreign": foreign(&other),
        "rows": top
            .iter()
            .take(TOP)
            .map(|((party, unit), (name, n, due))| json!({
                "party_id": party,
                "name": name,
                "amount": util::money(unit, *n),
                "days": (b.today - *due).whole_days(),
            }))
            .collect::<Vec<_>>(),
    })
}

/// Stock read once: the value per warehouse and the items at or under their reorder level.
async fn stock(ctx: &Ctx, b: &Book, can: &Can, out: &mut Map<String, Value>) -> Result<()> {
    let sm = sql::table(ctx, "stock", "stock_move")?;
    let it = sql::table(ctx, "stock", "item")?;
    let wh = sql::table(ctx, "stock", "warehouse")?;
    // One statement, so the levels are summed once for both blocks. `o` keeps the order of the
    // low rows; goods moved without a warehouse are in the default one.
    let value = if can.cost {
        format!(
            "union all \
             select 1, 0, w.id::text, w.name, coalesce(nullif(i.cost_unit, ''), $1), \
                    count(*) filter (where l.qty <> 0), round(sum(l.qty * i.cost_minor))::text, \
                    null, null \
             from level l join {it} i on i.id = l.item \
             join {wh} w \
               on w.id = coalesce(l.warehouse, (select id from {wh} where is_default limit 1)) \
             group by w.id, w.name, 5"
        )
    } else {
        String::new()
    };
    let all = fetch(
        ctx,
        format!(
            "with level as ( \
               select item, warehouse, \
                      sum(case when direction::text = 'in' then qty else -qty end) as qty \
               from {sm} where state::text = 'posted' and archived_at is null \
               group by item, warehouse), \
             total as (select item, sum(qty) as qty from level group by item), \
             low as ( \
               select i.id::text as id, i.name, trim_scale(coalesce(t.qty, 0))::text as q, \
                      trim_scale(i.reorder_level)::text as r, count(*) over () as c, \
                      row_number() over (order by coalesce(t.qty, 0) / i.reorder_level, i.name) as o \
               from {it} i left join total t on t.item = i.id \
               where i.archived_at is null and i.active and i.reorder_level > 0 \
                 and coalesce(t.qty, 0) <= i.reorder_level \
               order by o limit {TOP}) \
             select 0 as k, o, id, name, $1 as unit, c, null::text as n, q, r from low \
             {value} \
             order by k, o, name"
        ),
        std::slice::from_ref(&b.unit),
    )
    .await?;
    let (low, rows): (Vec<PgRow>, Vec<PgRow>) =
        all.into_iter().partition(|r| r.get::<i32, _>("k") == 0);
    out.insert(
        "low_stock".into(),
        json!({
            "count": low.first().map_or(0, |r| count(r, "c")),
            "rows": low
                .iter()
                .map(|r| json!({
                    "item_id": text(r, "id"),
                    "name": text(r, "name"),
                    "on_hand": text(r, "q"),
                    "reorder": text(r, "r"),
                }))
                .collect::<Vec<_>>(),
        }),
    );
    if !can.cost {
        return Ok(());
    }
    let mut places: BTreeMap<(String, String), (i64, i128)> = BTreeMap::new();
    let mut other: BTreeMap<String, i128> = BTreeMap::new();
    for r in &rows {
        let unit = text(r, "unit");
        let place = places.entry((text(r, "name"), text(r, "id"))).or_default();
        place.0 += count(r, "c");
        if unit == b.unit {
            place.1 += num(r, "n");
        } else {
            *other.entry(unit).or_default() += num(r, "n");
        }
    }
    let mut places: Vec<_> = places.into_iter().collect();
    places.sort_by_key(|(_, (_, n))| -*n);
    out.insert(
        "stock".into(),
        json!({
            "total": b.money(places.iter().map(|(_, (_, n))| n).sum()),
            "foreign": foreign(&other),
            "rows": places
                .iter()
                .map(|((name, id), (items, n))| json!({
                    "warehouse_id": id,
                    "name": name,
                    "items": items,
                    "value": b.money(*n),
                }))
                .collect::<Vec<_>>(),
        }),
    );
    Ok(())
}

/// The items that sold for the most in the period, returns taken off.
async fn best(ctx: &Ctx, b: &Book, ask: &Ask) -> Result<Value> {
    let il = sql::table(ctx, "trade", "invoice_line")?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let it = sql::table(ctx, "stock", "item")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let sign = "(case when i.kind::text = 'sale' then 1 else -1 end)";
    let rows = fetch(
        ctx,
        format!(
            "with sold as ( \
               select il.item, sum({sign} * il.qty) as q, \
                      sum({sign} * il.line_total_minor) as n \
               from {il} il join {inv} i on i.id = il.invoice left join {u} u on u.id = i.unit \
               where i.state::text = 'posted' and i.archived_at is null and il.archived_at is null \
                 and i.kind::text in ('sale', 'sale_return') and il.item is not null \
                 and (u.code is null or u.code = $3) \
                 and i.\"date\" >= $1::date and i.\"date\" <= $2::date \
               group by il.item order by 3 desc limit {TOP}) \
             select s.item::text as id, it.name, trim_scale(s.q)::text as q, s.n::text as n \
             from sold s join {it} it on it.id = s.item where s.n > 0 order by s.n desc, it.name"
        ),
        &[
            util::fmt_date(ask.from),
            util::fmt_date(ask.to),
            b.unit.clone(),
        ],
    )
    .await?;
    Ok(rows
        .iter()
        .map(|r| {
            json!({
                "item_id": text(r, "id"),
                "name": text(r, "name"),
                "qty": text(r, "q"),
                "amount": b.money(num(r, "n")),
            })
        })
        .collect())
}

/// Sale invoices of the period by where they stand.
async fn statuses(ctx: &Ctx, ask: &Ask) -> Result<Value> {
    let inv = sql::table(ctx, "trade", "invoice")?;
    let rows = fetch(
        ctx,
        format!(
            "select count(*) filter (where state::text in ('draft', 'pending')) as draft, \
                    count(*) filter (where state::text = 'void' and replaced_by is null) as void, \
                    count(*) filter (where state::text = 'posted' and coalesce(paid_minor, 0) >= total_minor) as paid, \
                    count(*) filter (where state::text = 'posted' and coalesce(paid_minor, 0) > 0 \
                                     and paid_minor < total_minor) as partial, \
                    count(*) filter (where state::text = 'posted' and coalesce(paid_minor, 0) = 0 \
                                     and total_minor > 0) as unpaid \
             from {inv} where kind::text = 'sale' and archived_at is null \
               and \"date\" >= $1::date and \"date\" <= $2::date"
        ),
        &[util::fmt_date(ask.from), util::fmt_date(ask.to)],
    )
    .await?;
    let mut out = Map::new();
    if let Some(r) = rows.first() {
        for k in ["draft", "unpaid", "partial", "paid", "void"] {
            out.insert(k.into(), count(r, k).into());
        }
    }
    Ok(Value::Object(out))
}

/// How many invoices, people, goods and warehouses the shop keeps.
async fn counts(ctx: &Ctx, can: &Can) -> Result<Value> {
    let inv = sql::table(ctx, "trade", "invoice")?;
    let pt = sql::table(ctx, "party", "party")?;
    let it = sql::table(ctx, "stock", "item")?;
    let wh = sql::table(ctx, "stock", "warehouse")?;
    let acc = sql::table(ctx, "money", "cash_account")?;
    let rows = fetch(
        ctx,
        format!(
            "select (select count(*) from {acc} where archived_at is null) as accounts, \
                    (select count(*) from {inv} where archived_at is null and kind::text = 'sale' \
                       and state::text <> 'void') as invoices, \
                    (select count(*) from {pt} where archived_at is null and active \
                       and kind::text in ('customer', 'both') \
                       and coalesce(code, '') <> 'WALKIN') as customers, \
                    (select count(*) from {it} where archived_at is null and active) as items, \
                    (select count(*) from {wh} where archived_at is null and active) as warehouses"
        ),
        &[],
    )
    .await?;
    let mut out = Map::new();
    if let Some(r) = rows.first() {
        let shown = [
            ("invoices", can.sales),
            ("customers", can.sales),
            ("items", can.stock),
            ("warehouses", can.stock),
            ("accounts", can.money),
        ];
        for (k, ok) in shown {
            if ok {
                out.insert(k.into(), count(r, k).into());
            }
        }
    }
    Ok(Value::Object(out))
}

/// Money expected in and out from dated cheques and supplier bills. An estimate.
async fn outlook(ctx: &Ctx, b: &Book, bills: &[Debt], start: i128) -> Result<Value> {
    let ch = sql::table(ctx, "money", "cheque")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let last = b.today + Duration::days(OUTLOOK_DAYS - 1);
    // a bill already late is expected today; a late cheque is not counted on
    let rows = fetch(
        ctx,
        format!(
            "select c.due_date::text as d, c.direction::text as dir, sum(c.amount_minor)::text as n \
             from {ch} c left join {u} u on u.id = c.unit \
             where c.archived_at is null and c.due_date >= $1::date and c.due_date <= $2::date \
               and (u.code is null or u.code = $3) \
               and ((c.direction::text = 'received' and c.status::text in ('on_hand', 'deposited')) \
                 or (c.direction::text = 'issued' and c.status::text = 'issued')) \
             group by 1, 2"
        ),
        &[
            util::fmt_date(b.today),
            util::fmt_date(last),
            b.unit.clone(),
        ],
    )
    .await?;
    let mut flow: HashMap<(String, bool), i128> = HashMap::new();
    for r in &rows {
        *flow
            .entry((text(r, "d"), text(r, "dir") == "received"))
            .or_default() += num(r, "n");
    }
    for d in bills.iter().filter(|d| d.unit == b.unit && d.due <= last) {
        *flow
            .entry((util::fmt_date(d.due.max(b.today)), false))
            .or_default() += d.n;
    }
    let mut balance = start;
    let days: Vec<Value> = (0..OUTLOOK_DAYS)
        .map(|i| {
            let d = util::fmt_date(b.today + Duration::days(i));
            let inflow = flow.get(&(d.clone(), true)).copied().unwrap_or(0);
            let out = flow.get(&(d.clone(), false)).copied().unwrap_or(0);
            balance += inflow - out;
            json!({
                "date": d,
                "in": b.money(inflow),
                "out": b.money(out),
                "balance": b.money(balance),
            })
        })
        .collect();
    Ok(json!({ "start": b.money(start), "days": days }))
}

/// The newest company rate of the dollar, when the books are kept in another currency.
async fn usd_rate(ctx: &Ctx, b: &Book) -> Result<Value> {
    if b.unit == "USD" {
        return Ok(Value::Null);
    }
    let today = util::fmt_date(b.today);
    let rows = util::company(ctx)
        .await?
        .and_then(|c| c.get("currency_rates").and_then(Value::as_array).cloned())
        .unwrap_or_default();
    let newest = rows
        .iter()
        .filter(|r| r["code"] == "USD" && r["date"].as_str().unwrap_or("") <= today.as_str())
        .max_by_key(|r| r["date"].as_str().unwrap_or("").to_string());
    Ok(newest.map_or_else(
        || json!({ "rate": null, "date": null }),
        |r| json!({ "rate": r["rate"], "date": r["date"].as_str().filter(|d| !d.is_empty()) }),
    ))
}

/// The daily or monthly sales and profit of the chart.
fn series(b: &Book, ask: &Ask, sales: Option<&Days>, profit: Option<&Days>) -> Value {
    let short = (ask.to - ask.from).whole_days() < SERIES_MAX_DAYS;
    let mut starts: Vec<(Date, Date)> = Vec::new();
    if short {
        let mut d = ask.from.min(ask.to - Duration::days(SERIES_MIN_DAYS - 1));
        while d <= ask.to {
            starts.push((d, d));
            d += Duration::days(1);
        }
    } else {
        let mut d = ask.from;
        while d <= ask.to {
            let next = month_floor(d, 1, ask.jalali);
            starts.push((d, (next - Duration::days(1)).min(ask.to)));
            d = next;
        }
    }
    let rows: Vec<Value> = starts
        .into_iter()
        .map(|(from, to)| {
            let mut row = Map::new();
            row.insert("from".into(), util::fmt_date(from).into());
            row.insert("to".into(), util::fmt_date(to).into());
            if let Some(s) = sales {
                row.insert("sales".into(), b.money(s.sum(from, to)));
            }
            if let Some(p) = profit {
                row.insert("profit".into(), b.money(p.sum(from, to)));
            }
            Value::Object(row)
        })
        .collect();
    json!({ "by": if short { "day" } else { "month" }, "rows": rows })
}

/// `sb_setup.dashboard.shop {from?, to?, prev_from?, prev_to?, calendar?}`.
pub async fn shop(ctx: &Ctx, input: &Value) -> Result<Value> {
    let today = sarbast_ledger::close::business_date(ctx).await?;
    let b = Book {
        unit: util::base_unit(ctx).await?,
        today,
    };
    let can = Can::of(ctx).await?;
    let ask = Ask::read(input, today)?;

    // this month against the same days of the month before, and the six-month chart
    let month = month_floor(today, 0, ask.jalali);
    let last_month = month_floor(today, -1, ask.jalali);
    let last_end = (last_month + (today - month)).min(month - Duration::days(1));
    let first_month = month_floor(today, 1 - MONTHS, ask.jalali);

    // one read of each source covers every block below
    let since = [
        ask.prev_from,
        ask.from.min(ask.to - Duration::days(SERIES_MIN_DAYS - 1)),
        first_month,
        today - Duration::days(SPARK_DAYS - 1),
    ]
    .into_iter()
    .min()
    .unwrap_or(ask.from);
    let until = ask.to.max(today);

    // Independent reads run side by side, each lane on a connection of its own, so the answer
    // takes about as long as its slowest lane.
    let tallies = counts(ctx, &can);
    let selling = async {
        if !can.sales {
            return Result::<_>::Ok(None);
        }
        Ok(Some(sales_days(ctx, &b, since, until, &ask).await?))
    };
    // the heaviest read of a big shop, so it has a lane of its own
    let owing = async {
        if !can.sales {
            return Result::<_>::Ok(Vec::new());
        }
        owed(ctx, &b, "sale", &ask).await
    };
    let ranking = async {
        if !can.sales {
            return Result::<_>::Ok(None);
        }
        let top = best(ctx, &b, &ask).await?;
        let states = statuses(ctx, &ask).await?;
        Ok(Some((top, states)))
    };
    let books = async {
        if !can.books {
            return Result::<_>::Ok(None);
        }
        let ledger = ledger_days(ctx, since, until).await?;
        let missing = missing_cost(ctx, &ask).await?;
        Ok(Some((ledger, missing)))
    };
    let funds = async {
        let mut part = Map::new();
        if can.money {
            part.insert("received".into(), received(ctx, &b, since, &ask).await?);
            let (cash, now) = cash(ctx, &b, &ask).await?;
            part.insert("cash".into(), cash);
            part.insert("cheques".into(), cheques(ctx, &b).await?);
            let bills = owed(ctx, &b, "purchase", &ask).await?;
            part.insert(
                "bills".into(),
                unpaid(&b, &bills, today + Duration::days(7)),
            );
            part.insert("outlook".into(), outlook(ctx, &b, &bills, now).await?);
            part.insert("usd_rate".into(), usd_rate(ctx, &b).await?);
            part.insert("flow".into(), money_flow(ctx, &b, &ask).await?);
        }
        if can.sales || can.money {
            let (owed, owing) = balances(ctx, &b).await?;
            if can.sales {
                part.insert("receivable".into(), owed);
            }
            if can.money {
                part.insert("payable".into(), owing);
            }
        }
        Result::<_>::Ok(part)
    };
    let goods = async {
        let mut part = Map::new();
        if can.stock {
            stock(ctx, &b, &can, &mut part).await?;
        }
        Result::<_>::Ok(part)
    };
    let (tallies, selling, owing, ranking, books, funds, goods) =
        tokio::try_join!(tallies, selling, owing, ranking, books, funds, goods)?;

    let mut out = Map::new();
    out.insert("today".into(), util::fmt_date(today).into());
    out.insert("unit".into(), b.unit.clone().into());
    out.insert(
        "can".into(),
        json!({ "sales": can.sales, "cost": can.books, "money": can.money, "stock": can.stock }),
    );
    out.insert("counts".into(), tallies);
    out.extend(funds);
    out.extend(goods);
    let mut sales = None;
    if let Some((days, invoices, other)) = selling {
        out.insert(
            "sales".into(),
            json!({
                "amount": b.money(days.sum(ask.from, ask.to)),
                "prev": b.money(days.sum(ask.prev_from, ask.prev_to)),
                "today": b.money(days.sum(today, today)),
                "count": invoices,
                "foreign": foreign(&other),
                "spark": b.spark(&days),
            }),
        );
        out.insert(
            "debts".into(),
            unpaid(&b, &owing, today - Duration::days(1)),
        );
        if let Some((top, mut states)) = ranking {
            states["overdue"] = owing
                .iter()
                .filter(|d| d.inside && d.due < today)
                .map(|d| d.count)
                .sum::<i64>()
                .into();
            out.insert("best".into(), top);
            out.insert("statuses".into(), states);
        }
        sales = Some(days);
    }

    let missing = books.as_ref().is_some_and(|(_, m)| *m);
    let ledger = books.map(|(l, _)| l);
    let profit_days = ledger.as_ref().map(Ledger::profit_days);
    if let (Some(l), Some(days)) = (&ledger, &profit_days) {
        let profit = l.profit(ask.from, ask.to);
        let revenue = l.revenue.sum(ask.from, ask.to);
        out.insert(
            "profit".into(),
            json!({
                "amount": b.money(profit),
                "prev": b.money(l.profit(ask.prev_from, ask.prev_to)),
                "margin_pct": crate::desk::margin_pct(revenue, profit),
                "missing_cost": missing,
                "spark": b.spark(days),
            }),
        );
        out.insert(
            "expenses".into(),
            json!({
                "amount": b.money(l.expenses.sum(ask.from, ask.to)),
                "prev": b.money(l.expenses.sum(ask.prev_from, ask.prev_to)),
            }),
        );
    }
    if can.sales {
        out.insert(
            "series".into(),
            series(&b, &ask, sales.as_ref(), profit_days.as_ref()),
        );
        let side = |from: Date, to: Date| {
            let mut row = Map::new();
            if let Some(s) = &sales {
                row.insert("sales".into(), b.money(s.sum(from, to)));
            }
            if let Some(l) = &ledger {
                row.insert("expenses".into(), b.money(l.expenses.sum(from, to)));
                row.insert(
                    "profit".into(),
                    b.money(l.profit(from, to) - l.expenses.sum(from, to)),
                );
            }
            Value::Object(row)
        };
        out.insert(
            "month".into(),
            json!({
                "from": util::fmt_date(month),
                "last_from": util::fmt_date(last_month),
                "last_to": util::fmt_date(last_end),
                "this": side(month, today),
                "last": side(last_month, last_end),
            }),
        );
        let months: Vec<Value> = (0..MONTHS)
            .map(|i| {
                let from = month_floor(today, i + 1 - MONTHS, ask.jalali);
                let to = (month_floor(from, 1, ask.jalali) - Duration::days(1)).min(today);
                let mut row = side(from, to);
                row["from"] = util::fmt_date(from).into();
                row["to"] = util::fmt_date(to).into();
                row
            })
            .collect();
        out.insert("months".into(), months.into());
    }

    Ok(Value::Object(out))
}
