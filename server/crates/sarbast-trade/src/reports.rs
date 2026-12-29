//! Trade reports as `ReportResult`: sales by day, item and customer, and aged receivables.
//! Every report takes `{from, to}` (dates, both required) and answers in base-unit amounts.
//! Sales are posted sale invoices less posted sale returns. Aged receivables is the `ar`
//! balance of each party as of `to`, aged by the newest debits first.

use std::collections::{BTreeMap, HashMap};

use rust_decimal::Decimal;
use sarbast_party::util::{base_unit_code, dec_str, money};
use sarbast_posting::{Code, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;
use time::{Date, Month};
use uuid::Uuid;

/// The reports of this crate, by key (`sb_trade.report.<key>`).
pub const KEYS: [&str; 12] = [
    "sales_daily",
    "sales_by_item",
    "sales_by_customer",
    "aged_receivables",
    "vat",
    "party_list",
    "item_performance",
    "cheque_status",
    "currency_split",
    "price_archive",
    "bank_accounts",
    "value_dates",
];

/// Longest range whose empty days are still listed by the daily report.
const MAX_FILLED_DAYS: i64 = 366;

/// Input schema shared by the reports: `from` and `to` required; any other key passes.
pub fn schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["from", "to"],
        "properties": {
            "id": { "type": "string" },
            "from": { "type": "string", "format": "date" },
            "to": { "type": "string", "format": "date" }
        }
    })
}

fn date_of(input: &Value, key: &str) -> Result<(Date, String)> {
    let text = input.get(key).and_then(Value::as_str).unwrap_or("");
    let text = sarbast_posting::posting::check_date(text)?;
    let mut parts = text.split('-').map(|p| p.parse::<i32>().unwrap_or(0));
    let (y, m, d) = (parts.next(), parts.next(), parts.next());
    let date = Month::try_from(m.unwrap_or(0) as u8)
        .ok()
        .and_then(|m| Date::from_calendar_date(y.unwrap_or(0), m, d.unwrap_or(0) as u8).ok())
        .ok_or_else(|| Code::Validation.with("not a date", &[("field", key.into())]))?;
    Ok((date, text))
}

/// Run report `key`.
pub async fn run(ctx: &Ctx, key: &str, input: &Value) -> Result<Value> {
    let (from_date, from) = date_of(input, "from")?;
    let (to_date, to) = date_of(input, "to")?;
    if from_date > to_date {
        return Err(Code::Validation.with("`from` is after `to`", &[("field", "from".into())]));
    }
    let unit = base_unit_code(ctx).await?;
    let body = match key {
        "sales_daily" => daily(ctx, &unit, (from_date, &from), (to_date, &to)).await?,
        "sales_by_item" => by_item(ctx, &unit, &from, &to).await?,
        "sales_by_customer" => by_customer(ctx, &unit, &from, &to).await?,
        "aged_receivables" => aged(ctx, &unit, &to).await?,
        "vat" => vat(ctx, &unit, &from, &to).await?,
        "party_list" => party_list(ctx, &unit).await?,
        "item_performance" => performance(ctx, &unit, &from, &to).await?,
        "price_archive" => price_archive(ctx, &unit, &from, &to).await?,
        "cheque_status" => cheque_status(ctx, &unit, &from, &to).await?,
        "currency_split" => currency_split(ctx, &to).await?,
        "bank_accounts" => bank_accounts(ctx, &from, &to).await?,
        "value_dates" => value_dates(ctx, &unit, &to).await?,
        _ => return Err(Code::NotFound.with("no such report", &[("id", key.into())])),
    };
    let mut out = json!({
        "id": input.get("id").and_then(Value::as_str).unwrap_or(key),
        "from": from,
        "to": to,
    });
    if let (Some(o), Value::Object(b)) = (out.as_object_mut(), body) {
        o.extend(b);
    }
    Ok(out)
}

fn col(key: &str, label: &str, kind: &str) -> Value {
    json!({ "key": key, "label": label, "kind": kind })
}

fn int(text: Option<String>) -> i128 {
    text.and_then(|s| s.split('.').next().and_then(|s| s.parse().ok()))
        .unwrap_or(0)
}

/// `-1` for a sale return, so returns subtract from sales.
const SIGN: &str = "(case when i.kind = 'sale' then 1 else -1 end)";
/// Posted sales and sale returns dated within `$1..=$2`.
const SOLD: &str = "i.state = 'posted' and i.archived_at is null \
    and i.kind in ('sale', 'sale_return') and i.\"date\" >= $1::date and i.\"date\" <= $2::date";

async fn fetch(ctx: &Ctx, query: String, binds: &[&str]) -> Result<Vec<sqlx::postgres::PgRow>> {
    let mut tx = sql::read_tx(ctx).await?;
    let mut q = sqlx::query(sqlx::AssertSqlSafe(query));
    for b in binds {
        q = q.bind(*b);
    }
    let rows = q.fetch_all(tx.conn()).await?;
    tx.commit().await?;
    Ok(rows)
}

async fn daily(ctx: &Ctx, unit: &str, from: (Date, &str), to: (Date, &str)) -> Result<Value> {
    let inv = sql::table(ctx, "trade", "invoice")?;
    let q = format!(
        "select i.\"date\"::date::text as k, \
                count(*) filter (where i.kind = 'sale') as c, \
                sum({SIGN} * (i.total_minor - i.tax_minor))::text as n \
         from {inv} i where {SOLD} group by 1"
    );
    let mut days: BTreeMap<String, (i64, i128)> = BTreeMap::new();
    if (to.0 - from.0).whole_days() < MAX_FILLED_DAYS {
        let mut d = Some(from.0);
        while let Some(day) = d.filter(|d| *d <= to.0) {
            let key = format!(
                "{:04}-{:02}-{:02}",
                day.year(),
                u8::from(day.month()),
                day.day()
            );
            days.insert(key, (0, 0));
            d = day.next_day();
        }
    }
    for r in fetch(ctx, q, &[from.1, to.1]).await? {
        days.insert(r.get("k"), (r.get("c"), int(r.get("n"))));
    }
    let (mut count, mut total) = (0i64, 0i128);
    let rows: Vec<Value> = days
        .into_iter()
        .map(|(day, (c, n))| {
            count += c;
            total += n;
            json!({ "date": day, "count": c.to_string(), "amount": money(unit, n) })
        })
        .collect();
    Ok(json!({
        "columns": [
            col("date", "date", "date"),
            col("count", "invoices", "qty"),
            col("amount", "amount", "money"),
        ],
        "rows": rows,
        "totals": { "date": "", "count": count.to_string(), "amount": money(unit, total) },
        "chart": { "kind": "line", "label_key": "date", "value_key": "amount" },
    }))
}

async fn by_item(ctx: &Ctx, unit: &str, from: &str, to: &str) -> Result<Value> {
    let inv = sql::table(ctx, "trade", "invoice")?;
    let lines = sql::table(ctx, "trade", "invoice_line")?;
    let items = sql::table(ctx, "stock", "item")?;
    let q = format!(
        "select coalesce(t.name, '') as name, \
                sum({SIGN} * l.qty)::text as q, \
                sum({SIGN} * l.line_total_minor)::text as n \
         from {lines} l join {inv} i on i.id = l.invoice left join {items} t on t.id = l.item \
         where {SOLD} and l.archived_at is null \
         group by l.item, t.name order by sum({SIGN} * l.line_total_minor) desc, t.name"
    );
    let mut total = 0i128;
    let rows: Vec<Value> = fetch(ctx, q, &[from, to])
        .await?
        .iter()
        .map(|r| {
            let n = int(r.get("n"));
            total += n;
            let qty: Decimal = r
                .get::<Option<String>, _>("q")
                .and_then(|s| s.parse().ok())
                .unwrap_or(Decimal::ZERO);
            json!({ "name": r.get::<String, _>("name"), "qty": dec_str(qty), "amount": money(unit, n) })
        })
        .collect();
    Ok(json!({
        "columns": [
            col("name", "item", "text"),
            col("qty", "qty", "qty"),
            col("amount", "amount", "money"),
        ],
        "rows": rows,
        "totals": { "name": "", "qty": "", "amount": money(unit, total) },
        "chart": { "kind": "bar", "label_key": "name", "value_key": "amount" },
    }))
}

async fn by_customer(ctx: &Ctx, unit: &str, from: &str, to: &str) -> Result<Value> {
    let inv = sql::table(ctx, "trade", "invoice")?;
    let parties = sql::table(ctx, "party", "party")?;
    let q = format!(
        "select coalesce(p.name, '') as name, \
                count(*) filter (where i.kind = 'sale') as c, \
                sum({SIGN} * (i.total_minor - i.tax_minor))::text as n \
         from {inv} i left join {parties} p on p.id = i.party \
         where {SOLD} group by i.party, p.name \
         order by sum({SIGN} * (i.total_minor - i.tax_minor)) desc, p.name"
    );
    let (mut count, mut total) = (0i64, 0i128);
    let rows: Vec<Value> = fetch(ctx, q, &[from, to])
        .await?
        .iter()
        .map(|r| {
            let c: i64 = r.get("c");
            let n = int(r.get("n"));
            count += c;
            total += n;
            json!({ "name": r.get::<String, _>("name"), "count": c.to_string(), "amount": money(unit, n) })
        })
        .collect();
    Ok(json!({
        "columns": [
            col("name", "customer", "text"),
            col("count", "invoices", "qty"),
            col("amount", "amount", "money"),
        ],
        "rows": rows,
        "totals": { "name": "", "count": count.to_string(), "amount": money(unit, total) },
        "chart": { "kind": "bar", "label_key": "name", "value_key": "amount" },
    }))
}

/// VAT (TP-143): every posted invoice carrying tax, with the tax collected on sales, the tax paid
/// on purchases (returns subtract) and what is left to pay. Sales another module posted (income and
/// output tax in one entry) are read from the ledger, so no module has to be named here.
async fn vat(ctx: &Ctx, unit: &str, from: &str, to: &str) -> Result<Value> {
    let inv = sql::table(ctx, "trade", "invoice")?;
    let parties = sql::table(ctx, "party", "party")?;
    let entries = sql::table(ctx, "ledger", "journal_entry")?;
    let lines = sql::table(ctx, "ledger", "journal_line")?;
    let accounts = sql::table(ctx, "ledger", "account")?;
    let q = format!(
        "select i.\"date\"::date::text as k, i.number as number, i.kind as kind, \
                coalesce(p.name, '') as name, (i.total_minor - i.tax_minor)::text as n, \
                i.tax_minor::text as t \
         from {inv} i left join {parties} p on p.id = i.party \
         where i.state = 'posted' and i.archived_at is null and i.tax_minor <> 0 \
           and i.\"date\" >= $1::date and i.\"date\" <= $2::date \
         union all \
         select e.\"date\"::date::text, e.number, 'sale', coalesce(max(p.name), ''), \
                sum(case when a.type = 'income' \
                         then l.base_credit_minor - l.base_debit_minor else 0 end)::text, \
                sum(case when a.system_key = 'tax_payable' \
                         then l.base_credit_minor - l.base_debit_minor else 0 end)::text \
         from {entries} e join {lines} l on l.entry = e.id and l.archived_at is null \
              join {accounts} a on a.id = l.account left join {parties} p on p.id = l.party \
         where e.state = 'posted' and e.reverses is null and e.archived_at is null \
           and coalesce(e.source_kind, '') not like 'trade.%' \
           and e.\"date\" >= $1::date and e.\"date\" <= $2::date \
         group by e.id, e.\"date\", e.number \
         having sum(case when a.type = 'income' then 1 else 0 end) > 0 \
            and sum(case when a.system_key = 'tax_payable' \
                         then l.base_credit_minor - l.base_debit_minor else 0 end) <> 0 \
         order by 1, 2"
    );
    let (mut output, mut input) = (0i128, 0i128);
    let rows: Vec<Value> = fetch(ctx, q, &[from, to])
        .await?
        .iter()
        .map(|r| {
            let kind: String = r.get("kind");
            let sign: i128 = if kind.ends_with("_return") { -1 } else { 1 };
            let (net, tax) = (sign * int(r.get("n")), sign * int(r.get("t")));
            let (out, paid) = if kind.starts_with("sale") {
                (tax, 0)
            } else {
                (0, tax)
            };
            output += out;
            input += paid;
            json!({
                "date": r.get::<String, _>("k"),
                "number": r.get::<String, _>("number"),
                "name": r.get::<String, _>("name"),
                "amount": money(unit, net),
                "output_tax": money(unit, out),
                "input_tax": money(unit, paid),
                "payable": money(unit, out - paid),
            })
        })
        .collect();
    Ok(json!({
        "columns": [
            col("date", "date", "date"),
            col("number", "number", "text"),
            col("name", "contact", "text"),
            col("amount", "net_amount", "money"),
            col("output_tax", "output_tax", "money"),
            col("input_tax", "input_tax", "money"),
            col("payable", "tax_payable", "money"),
        ],
        "rows": rows,
        "totals": {
            "date": "",
            "number": "",
            "name": "",
            "amount": "",
            "output_tax": money(unit, output),
            "input_tax": money(unit, input),
            "payable": money(unit, output - input),
        },
    }))
}

/// Split a positive `balance` into the 0-30, 31-60, 61-90 and over-90 day buckets by giving it to
/// the newest debits first; `debits` are `(age in days, amount)`, youngest first.
pub fn age_buckets(balance: i128, debits: &[(i32, i128)]) -> [i128; 4] {
    let mut buckets = [0i128; 4];
    let mut left = balance;
    for &(age, amount) in debits {
        if left <= 0 {
            break;
        }
        let part = amount.min(left);
        let i = match age {
            ..=30 => 0,
            31..=60 => 1,
            61..=90 => 2,
            _ => 3,
        };
        buckets[i] += part;
        left -= part;
    }
    // a balance no debit explains is the oldest
    buckets[3] += left.max(0);
    buckets
}

/// Cheques due within `from..=to` (plus every bounced one), received and issued, with status and party (TP-147).
/// The total counts only cheques in the base unit.
async fn cheque_status(ctx: &Ctx, unit: &str, from: &str, to: &str) -> Result<Value> {
    let recs = st::list_all(ctx, "money", "cheque", None, &["due_date", "number"]).await?;
    let (mut rows, mut total) = (Vec::new(), 0i128);
    let who: Vec<Uuid> = recs
        .iter()
        .filter_map(|r| st::uuid_of(r, "party"))
        .collect();
    let names = sql::column_of(ctx, "party", "party", "name", &who).await?;
    let mut units: HashMap<Uuid, String> = HashMap::new();
    for r in &recs {
        let due = st::str_of(r, "due_date").unwrap_or("");
        // a bounced cheque stays visible whatever its due date: it still needs follow-up
        let bounced = st::str_of(r, "status") == Some("bounced");
        if !bounced && (due < from || due > to) {
            continue;
        }
        let party = st::uuid_of(r, "party")
            .and_then(|id| names.get(&id).cloned())
            .unwrap_or_default();
        let code = match st::uuid_of(r, "unit") {
            Some(u) => match units.get(&u) {
                Some(c) => c.clone(),
                None => {
                    let rec = st::get(ctx, "ledger", "unit", u).await?;
                    let c = st::str_of(&rec, "code").unwrap_or("").to_string();
                    units.insert(u, c.clone());
                    c
                }
            },
            None => unit.to_string(),
        };
        let minor = st::minor_of(r, "amount_minor");
        if code == unit {
            total += minor;
        }
        let s = |k: &str| st::str_of(r, k).unwrap_or("").to_string();
        rows.push(json!({
            "number": s("number"),
            "party": party,
            "bank": s("bank"),
            "due_date": due,
            "direction": st::str_of(r, "direction").unwrap_or("received"),
            "status": st::str_of(r, "status").unwrap_or("on_hand"),
            "amount": money(&code, minor),
        }));
    }
    Ok(json!({
        "columns": [
            col("number", "number", "text"),
            col("party", "party", "text"),
            col("bank", "bank", "text"),
            col("due_date", "due_date", "date"),
            col("direction", "direction", "enum"),
            col("status", "status", "enum"),
            col("amount", "amount", "money"),
        ],
        "rows": rows,
        "totals": { "number": "", "amount": money(unit, total) },
    }))
}

/// Every customer and supplier, hidden ones included, with phone, group and balance (TP-150).
/// Positive balance = the party owes us.
async fn party_list(ctx: &Ctx, unit: &str) -> Result<Value> {
    let recs = st::list_all(ctx, "party", "party", None, &["code"]).await?;
    let bal = sarbast_party::party::balances(ctx).await?;
    let (mut rows, mut total) = (Vec::new(), 0i128);
    for r in &recs {
        let kind = st::str_of(r, "kind").unwrap_or("");
        if !matches!(kind, "customer" | "supplier" | "both") {
            continue;
        }
        let b = st::id_of(r)
            .ok()
            .and_then(|id| bal.get(&id).copied())
            .unwrap_or(0);
        total += b;
        let hidden = r.get("active").and_then(Value::as_bool) == Some(false);
        let s = |k: &str| st::str_of(r, k).unwrap_or("").to_string();
        rows.push(json!({
            "code": s("code"),
            "name": s("name"),
            "group": s("group_name"),
            "phone": s("phone"),
            "status": if hidden { "hidden" } else { "active" },
            "balance": money(unit, b),
        }));
    }
    Ok(json!({
        "columns": [
            col("code", "code", "text"),
            col("name", "name", "text"),
            col("group", "group", "text"),
            col("phone", "phone", "text"),
            col("status", "status", "enum"),
            col("balance", "balance", "money"),
        ],
        "rows": rows,
        "totals": { "code": "", "balance": money(unit, total) },
    }))
}

/// Cash and bank balances kept apart per currency or coin, as of `to` (TP-158). Each row is in its
/// own unit; there is no grand total because the units cannot be added together.
async fn currency_split(ctx: &Ctx, to: &str) -> Result<Value> {
    let recs = st::list_all(ctx, "money", "cash_account", None, &[]).await?;
    let mut ids: Vec<String> = recs
        .iter()
        .filter_map(|r| st::uuid_of(r, "account").map(|u| u.to_string()))
        .collect();
    // the same set the box status reads: the system cash and bank lines count too (F70)
    for key in ["cash", "bank"] {
        if let Some(a) =
            st::find_one(ctx, "ledger", "account", json!({ "system_key": key })).await?
            && let Ok(id) = st::id_of(&a)
            && !ids.contains(&id.to_string())
        {
            ids.push(id.to_string());
        }
    }
    let base = base_unit_code(ctx).await?;
    let mut base_total: Option<i128> = None;
    let mut rows = Vec::new();
    if !ids.is_empty() {
        let l = sql::table(ctx, "ledger", "journal_line")?;
        let e = sql::table(ctx, "ledger", "journal_entry")?;
        let u = sql::table(ctx, "ledger", "unit")?;
        let q = format!(
            "select un.code as code, count(distinct l.account)::text as accounts, \
             coalesce(sum(l.debit_minor - l.credit_minor), 0)::text as b \
             from {l} l join {e} e on e.id = l.entry join {u} un on un.id = l.unit \
             where l.account = any($1::uuid[]) and e.state in {} and e.\"date\" <= $2::date \
             group by un.code order by un.code",
            sql::COUNTED_STATES
        );
        let arr = format!("{{{}}}", ids.join(","));
        for r in fetch(ctx, q, &[&arr, to]).await? {
            let code: String = r.try_get("code")?;
            let accounts: String = r.try_get("accounts")?;
            let b = int(r.try_get::<Option<String>, _>("b")?);
            if code == base {
                base_total = Some(b);
            }
            rows.push(
                json!({ "currency": code, "accounts": accounts, "balance": money(&code, b) }),
            );
        }
    }
    Ok(json!({
        "columns": [
            col("currency", "currency", "text"),
            col("accounts", "accounts", "text"),
            col("balance", "balance", "money"),
        ],
        "rows": rows,
        // only the base unit adds up; foreign units and coins stay on their own rows
        "totals": match base_total {
            Some(b) => json!({ "currency": base, "accounts": "", "balance": money(&base, b) }),
            None => json!({}),
        },
    }))
}

/// Every party with money to settle, split by settlement date as of `to` (TP-042): due by `to`,
/// due the next day, due later. A line with no date of its own counts on the invoice due date,
/// else on the entry date. Positive: the party owes us.
async fn value_dates(ctx: &Ctx, unit: &str, to: &str) -> Result<Value> {
    let jl = sql::table(ctx, "ledger", "journal_line")?;
    let je = sql::table(ctx, "ledger", "journal_entry")?;
    let acc = sql::table(ctx, "ledger", "account")?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let pt = sql::table(ctx, "party", "party")?;
    let day = "coalesce(l.value_date, i.due_date, e.\"date\")";
    let net = "l.base_debit_minor - l.base_credit_minor";
    let q = format!(
        "select coalesce(max(p.name), '') as name,                 coalesce(sum({net}) filter (where {day} <= $1::date), 0)::text as due,                 coalesce(sum({net}) filter (where {day} = $1::date + 1), 0)::text as tomorrow,                 coalesce(sum({net}) filter (where {day} > $1::date + 1), 0)::text as later          from {jl} l join {je} e on e.id = l.entry join {acc} a on a.id = l.account          left join {inv} i on i.id::text = split_part(e.source_id, ':', 1)          left join {pt} p on p.id = l.party          where l.party is not null and l.archived_at is null and e.archived_at is null            and e.state in {} and a.system_key in ('ar', 'ap')          group by l.party order by 1",
        sql::COUNTED_STATES
    );
    let mut rows = Vec::new();
    let mut sum = (0i128, 0i128, 0i128);
    for r in fetch(ctx, q, &[to]).await? {
        let name: String = r.try_get("name")?;
        let due = int(r.try_get::<Option<String>, _>("due")?);
        let tomorrow = int(r.try_get::<Option<String>, _>("tomorrow")?);
        let later = int(r.try_get::<Option<String>, _>("later")?);
        if due == 0 && tomorrow == 0 && later == 0 {
            continue;
        }
        sum = (sum.0 + due, sum.1 + tomorrow, sum.2 + later);
        rows.push(json!({
            "name": name,
            "due": money(unit, due),
            "tomorrow": money(unit, tomorrow),
            "later": money(unit, later),
            "total": money(unit, due + tomorrow + later),
        }));
    }
    Ok(json!({
        "columns": [
            col("name", "name", "text"),
            col("due", "due", "money"),
            col("tomorrow", "tomorrow", "money"),
            col("later", "later", "money"),
            col("total", "total", "money"),
        ],
        "rows": rows,
        "totals": {
            "name": "",
            "due": money(unit, sum.0),
            "tomorrow": money(unit, sum.1),
            "later": money(unit, sum.2),
            "total": money(unit, sum.0 + sum.1 + sum.2),
        },
    }))
}

/// Bank accounts with their statement figures over from..=to (TP-148): opening balance, money in,
/// money out and closing balance per bank account, each in the account's own unit.
async fn bank_accounts(ctx: &Ctx, from: &str, to: &str) -> Result<Value> {
    let recs = st::list_all(ctx, "money", "cash_account", None, &["name"]).await?;
    let banks: Vec<_> = recs
        .iter()
        .filter(|r| st::str_of(r, "kind") == Some("bank"))
        .collect();
    let ids: Vec<String> = banks
        .iter()
        .filter_map(|r| st::uuid_of(r, "account").map(|u| u.to_string()))
        .collect();
    let mut sums: std::collections::HashMap<String, (String, i128, i128, i128)> =
        std::collections::HashMap::new();
    if !ids.is_empty() {
        let l = sql::table(ctx, "ledger", "journal_line")?;
        let e = sql::table(ctx, "ledger", "journal_entry")?;
        let u = sql::table(ctx, "ledger", "unit")?;
        let q = format!(
            "select l.account::text as acc, un.code as code, \
             coalesce(sum(case when e.\"date\" < $2::date or e.purpose = 'opening' then l.debit_minor - l.credit_minor else 0 end), 0)::text as op, \
             coalesce(sum(case when e.\"date\" >= $2::date and e.purpose is distinct from 'opening' then l.debit_minor else 0 end), 0)::text as inn, \
             coalesce(sum(case when e.\"date\" >= $2::date and e.purpose is distinct from 'opening' then l.credit_minor else 0 end), 0)::text as outt \
             from {l} l join {e} e on e.id = l.entry join {u} un on un.id = l.unit \
             where l.account = any($1::uuid[]) and e.state in {} and e.\"date\" <= $3::date \
             group by l.account, un.code",
            sql::COUNTED_STATES
        );
        let arr = format!("{{{}}}", ids.join(","));
        for r in fetch(ctx, q, &[&arr, from, to]).await? {
            let acc: String = r.try_get("acc")?;
            let code: String = r.try_get("code")?;
            sums.insert(
                acc,
                (
                    code,
                    int(r.try_get::<Option<String>, _>("op")?),
                    int(r.try_get::<Option<String>, _>("inn")?),
                    int(r.try_get::<Option<String>, _>("outt")?),
                ),
            );
        }
    }
    let mut rows = Vec::new();
    for b in banks {
        let acc = st::uuid_of(b, "account")
            .map(|u| u.to_string())
            .unwrap_or_default();
        let (code, op, inn, out) = sums.get(&acc).cloned().unwrap_or_default();
        let m = |v: i128| {
            if code.is_empty() {
                json!("")
            } else {
                money(&code, v)
            }
        };
        rows.push(json!({
            "name": st::str_of(b, "name").unwrap_or(""),
            "account_no": st::str_of(b, "account_no").unwrap_or(""),
            "opening": m(op),
            "money_in": m(inn),
            "money_out": m(out),
            "closing": m(op + inn - out),
        }));
    }
    Ok(json!({
        "columns": [
            col("name", "bank", "text"),
            col("account_no", "account_no", "text"),
            col("opening", "opening", "money"),
            col("money_in", "money_in", "money"),
            col("money_out", "money_out", "money"),
            col("closing", "closing", "money"),
        ],
        "rows": rows,
        "totals": null,
    }))
}

/// Per item: net quantity and cost bought, the average buy price, net quantity and takings sold,
/// the average sell price and the margin per unit (TP-151). Returns net off their own side.
async fn performance(ctx: &Ctx, unit: &str, from: &str, to: &str) -> Result<Value> {
    let inv = sql::table(ctx, "trade", "invoice")?;
    let lines = sql::table(ctx, "trade", "invoice_line")?;
    let items = sql::table(ctx, "stock", "item")?;
    let side = |plus: &str, minus: &str, col: &str| {
        format!(
            "sum(case when i.kind = '{plus}' then l.{col} when i.kind = '{minus}' then -l.{col} else 0 end)::text"
        )
    };
    let q = format!(
        "select coalesce(t.name, '') as name, {bq} as bq, {bn} as bn, {sq} as sq, {sn} as sn \
         from {lines} l join {inv} i on i.id = l.invoice left join {items} t on t.id = l.item \
         where i.state = 'posted' and i.archived_at is null and l.archived_at is null \
           and i.\"date\" >= $1::date and i.\"date\" <= $2::date \
         group by l.item, t.name order by t.name",
        bq = side("purchase", "purchase_return", "qty"),
        bn = side("purchase", "purchase_return", "line_total_minor"),
        sq = side("sale", "sale_return", "qty"),
        sn = side("sale", "sale_return", "line_total_minor"),
    );
    let dec = |r: &sqlx::postgres::PgRow, k: &str| -> Decimal {
        r.get::<Option<String>, _>(k)
            .and_then(|s| s.parse().ok())
            .unwrap_or(Decimal::ZERO)
    };
    let avg = |n: i128, q: Decimal| -> Option<i128> {
        (q > Decimal::ZERO).then(|| (Decimal::from_i128_with_scale(n, 0) / q).round().mantissa())
    };
    let (mut bought, mut sold) = (0i128, 0i128);
    let mut rows = Vec::new();
    for r in fetch(ctx, q, &[from, to]).await? {
        let (bq, sq) = (dec(&r, "bq"), dec(&r, "sq"));
        let (bn, sn) = (int(r.get("bn")), int(r.get("sn")));
        if bq == Decimal::ZERO && sq == Decimal::ZERO && bn == 0 && sn == 0 {
            continue;
        }
        bought += bn;
        sold += sn;
        let (ab, asell) = (avg(bn, bq), avg(sn, sq));
        let m = |v: Option<i128>| v.map_or(json!(""), |v| money(unit, v));
        rows.push(json!({
            "name": r.get::<String, _>("name"),
            "bought_qty": dec_str(bq),
            "bought": money(unit, bn),
            "avg_buy": m(ab),
            "sold_qty": dec_str(sq),
            "sold": money(unit, sn),
            "avg_sell": m(asell),
            "margin": m(ab.zip(asell).map(|(b, s)| s - b)),
        }));
    }
    Ok(json!({
        "columns": [
            col("name", "item", "text"),
            col("bought_qty", "bought_qty", "qty"),
            col("bought", "bought", "money"),
            col("avg_buy", "avg_buy", "money"),
            col("sold_qty", "sold_qty", "qty"),
            col("sold", "sold", "money"),
            col("avg_sell", "avg_sell", "money"),
            col("margin", "margin", "money"),
        ],
        "rows": rows,
        "totals": { "name": "", "bought": money(unit, bought), "sold": money(unit, sold) },
    }))
}

/// Price archive (TP-156): per item and day, the average price it was bought at and sold at,
/// from posted purchase and sale invoices (returns net off their own side).
async fn price_archive(ctx: &Ctx, unit: &str, from: &str, to: &str) -> Result<Value> {
    let inv = sql::table(ctx, "trade", "invoice")?;
    let lines = sql::table(ctx, "trade", "invoice_line")?;
    let items = sql::table(ctx, "stock", "item")?;
    let side = |plus: &str, minus: &str, col: &str| {
        format!(
            "sum(case when i.kind = '{plus}' then l.{col} when i.kind = '{minus}' then -l.{col} else 0 end)::text"
        )
    };
    let q = format!(
        "select i.\"date\"::date::text as d, coalesce(t.name, '') as name, {bq} as bq, {bn} as bn, {sq} as sq, {sn} as sn \
         from {lines} l join {inv} i on i.id = l.invoice left join {items} t on t.id = l.item \
         where i.state = 'posted' and i.archived_at is null and l.archived_at is null \
           and i.\"date\" >= $1::date and i.\"date\" <= $2::date \
         group by 1, l.item, t.name order by t.name, 1",
        bq = side("purchase", "purchase_return", "qty"),
        bn = side("purchase", "purchase_return", "line_total_minor"),
        sq = side("sale", "sale_return", "qty"),
        sn = side("sale", "sale_return", "line_total_minor"),
    );
    let dec = |r: &sqlx::postgres::PgRow, k: &str| -> Decimal {
        r.get::<Option<String>, _>(k)
            .and_then(|s| s.parse().ok())
            .unwrap_or(Decimal::ZERO)
    };
    let avg = |n: i128, q: Decimal| -> Option<i128> {
        (q > Decimal::ZERO).then(|| (Decimal::from_i128_with_scale(n, 0) / q).round().mantissa())
    };
    let mut rows = Vec::new();
    for r in fetch(ctx, q, &[from, to]).await? {
        let (bq, sq) = (dec(&r, "bq"), dec(&r, "sq"));
        let (ab, asell) = (avg(int(r.get("bn")), bq), avg(int(r.get("sn")), sq));
        if ab.is_none() && asell.is_none() {
            continue;
        }
        let m = |v: Option<i128>| v.map_or(json!(""), |v| money(unit, v));
        rows.push(json!({
            "name": r.get::<String, _>("name"),
            "date": r.get::<String, _>("d"),
            "avg_buy": m(ab),
            "avg_sell": m(asell),
        }));
    }
    Ok(json!({
        "columns": [
            col("name", "item", "text"),
            col("date", "date", "date"),
            col("avg_buy", "avg_buy", "money"),
            col("avg_sell", "avg_sell", "money"),
        ],
        "rows": rows,
        "totals": null,
    }))
}

/// One customer while ageing: name, net balance, and each debit with its age in days.
type Ageing = (String, i128, Vec<(i32, i128)>);

async fn aged(ctx: &Ctx, unit: &str, to: &str) -> Result<Value> {
    let jl = sql::table(ctx, "ledger", "journal_line")?;
    let je = sql::table(ctx, "ledger", "journal_entry")?;
    let acc = sql::table(ctx, "ledger", "account")?;
    let pt = sql::table(ctx, "party", "party")?;
    // an entry and its mirror cancel out, so neither ages anything
    let q = format!(
        "select l.party, ($1::date - e.\"date\"::date) as age, max(p.name) as name, \
                coalesce(sum(l.base_debit_minor) filter (where l.base_debit_minor > 0), 0)::text as d, \
                coalesce(sum(l.base_debit_minor - l.base_credit_minor), 0)::text as n \
         from {jl} l join {je} e on e.id = l.entry join {acc} a on a.id = l.account \
         left join {pt} p on p.id = l.party \
         where l.party is not null and l.archived_at is null and e.archived_at is null \
           and a.system_key = 'ar' and e.state in {states} and e.\"date\" <= $1::date \
           and e.reverses is null \
           and not exists (select 1 from {je} m where m.reverses = e.id \
                 and m.archived_at is null and m.\"date\" <= $1::date) \
         group by l.party, age order by age",
        states = sql::COUNTED_STATES
    );
    let mut parties: HashMap<Uuid, Ageing> = HashMap::new();
    for r in fetch(ctx, q, &[to]).await? {
        let d = int(r.get("d"));
        let p = parties.entry(r.get("party")).or_default();
        p.0 = r.get::<Option<String>, _>("name").unwrap_or_default();
        p.1 += int(r.get("n"));
        if d > 0 {
            p.2.push((r.get("age"), d));
        }
    }
    let mut list = Vec::new();
    for (name, balance, debits) in parties.into_values() {
        if balance <= 0 {
            continue;
        }
        list.push((name, balance, age_buckets(balance, &debits)));
    }
    list.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    let (mut sums, mut total) = ([0i128; 4], 0i128);
    let rows: Vec<Value> = list
        .into_iter()
        .map(|(name, balance, b)| {
            for (s, v) in sums.iter_mut().zip(b) {
                *s += v;
            }
            total += balance;
            json!({
                "name": name,
                "d30": money(unit, b[0]),
                "d60": money(unit, b[1]),
                "d90": money(unit, b[2]),
                "older": money(unit, b[3]),
                "total": money(unit, balance),
            })
        })
        .collect();
    Ok(json!({
        "columns": [
            col("name", "customer", "text"),
            col("d30", "d0_30", "money"),
            col("d60", "d31_60", "money"),
            col("d90", "d61_90", "money"),
            col("older", "d90_plus", "money"),
            col("total", "total", "money"),
        ],
        "rows": rows,
        "totals": {
            "name": "",
            "d30": money(unit, sums[0]),
            "d60": money(unit, sums[1]),
            "d90": money(unit, sums[2]),
            "older": money(unit, sums[3]),
            "total": money(unit, total),
        },
        "chart": { "kind": "bar", "label_key": "name", "value_key": "total" },
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_balance_is_aged_from_the_newest_debit() {
        let debits = [(5, 100), (45, 100), (200, 500)];
        assert_eq!(age_buckets(250, &debits), [100, 100, 0, 50]);
        assert_eq!(age_buckets(40, &debits), [40, 0, 0, 0]);
        assert_eq!(age_buckets(900, &debits), [100, 100, 0, 700]);
    }
}
