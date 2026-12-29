//! The desk assistant (`sb_setup.assistant.ask`): a keyword router over fixed questions, each
//! answered by a fixed query on the books. It returns a message key, its parameters (amounts as
//! minor-unit strings), the rows behind the answer and a link; the UI writes the sentence.

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;
use time::{Date, Duration};

use sarbast_ledger::accounts::sums;
use sarbast_posting::{jalali, sql, st};

use crate::desk;
use crate::util::{self, num};

/// Rows an answer lists at most.
const ROWS: i64 = 8;

/// Spelling folded to one form: Arabic yeh and kaf, half spaces, Persian and Arabic digits.
pub fn fold(text: &str) -> String {
    let mapped: String = text
        .to_lowercase()
        .chars()
        .filter_map(|c| match c {
            'ي' | 'ى' => Some('ی'),
            'ك' => Some('ک'),
            '\u{200c}' | '؟' | '?' | '!' | '.' | '،' | ',' | '«' | '»' => Some(' '),
            '۰'..='۹' => char::from_digit(c as u32 - '۰' as u32, 10),
            '٠'..='٩' => char::from_digit(c as u32 - '٠' as u32, 10),
            '\u{64b}'..='\u{65f}' => None,
            _ => Some(c),
        })
        .collect();
    mapped.split_whitespace().collect::<Vec<_>>().join(" ")
}

const SALE: &[&str] = &["فروش", "فروخت", "sale", "sell", "sold", "فرۆش", "فرۆشت"];
const BUY: &[&str] = &["خرید", "purchase", "bought", "کڕین", "کڕیم"];
const DEBT: &[&str] = &["بده", "طلب", "owe", "debt", "receivable", "قەرز"];
const WE_OWE: &[&str] = &[
    "بدهکارم",
    "بدهکاریم",
    "بدهی من",
    "بدهی ما",
    "ما بده",
    "من بده",
    "طلبکار",
    "we owe",
    "i owe",
    "payable",
    "قەرزارم",
    "قەرزارین",
];
const CHEQUE: &[&str] = &["چک", "cheque", "check", "چەک"];
const BEST: &[&str] = &[
    "پرفروش",
    "بیشتر",
    "بهترین",
    "best",
    "top",
    "most",
    "زۆرترین",
    "باشترین",
];

fn has(q: &str, words: &[&str]) -> bool {
    words.iter().any(|w| q.contains(w))
}

/// The question kind of folded text, `unknown` when nothing matches. Names of goods and people are
/// looked up afterwards, so `item` and `person` here only mean "about one named thing".
pub fn topic(question: &str) -> &'static str {
    let q = fold(question);
    let q = q.as_str();
    let best = has(q, BEST);
    if has(q, CHEQUE) {
        return if has(q, &["پرداخت", "صادر", "دادم", "pay", "issued", "دەدەم"]) {
            "cheques_pay"
        } else {
            "cheques_due"
        };
    }
    if has(q, &["قسط", "اقساط", "instal", "قیست"]) {
        return "instalments_due";
    }
    if has(q, &["سود", "زیان", "profit", "قازانج"]) {
        return "profit";
    }
    if has(q, &["هزینه", "خرج", "expense", "spent", "خەرج"]) {
        return "expenses";
    }
    if has(q, &["تسویه نشده", "پرداخت نشده", "unpaid", "نەدراو"]) {
        return "unpaid_invoices";
    }
    if has(
        q,
        &[
            "ارزش موجودی",
            "ارزش انبار",
            "ارزش کالا",
            "stock value",
            "بەهای کۆگا",
        ],
    ) {
        return "stock_value";
    }
    if has(q, &["قیمت", "چنده", "price", "نرخی"]) {
        return "item_price";
    }
    if has(q, &["تموم", "تمام", "ناموجود", "out of stock", "نەماوە"]) {
        return "out_of_stock";
    }
    if has(q, &["کم شده", "رو به اتمام", "low", "کەم"]) || (has(q, &["موجودی"]) && has(q, &["کم"]))
    {
        return "low_stock";
    }
    if has(
        q,
        &[
            "فروش نرفته",
            "نفروخت",
            "راکد",
            "unsold",
            "slow",
            "نەفرۆشراو",
        ],
    ) {
        return "unsold";
    }
    if best && has(q, DEBT) {
        return if has(q, WE_OWE) {
            "top_creditor"
        } else {
            "top_debtor"
        };
    }
    if best && has(q, &["مشتری", "customer", "کڕیار", "خریدار"]) {
        return "best_customers";
    }
    if best && (has(q, SALE) || has(q, &["کالا", "جنس", "item", "کاڵا"])) {
        return "best_items";
    }
    if has(q, DEBT) || has(q, &["حساب", "balance", "account", "هەژمار"]) {
        if has(q, WE_OWE) {
            return "payable";
        }
        if has(q, &["بانک", "bank"]) {
            return "bank";
        }
        if best || has(q, &["کی ", "چه کسانی", "کیا", "who", "کێ "]) {
            return "top_debtor";
        }
        return "person_or_receivable";
    }
    if has(q, &["بانک", "bank"]) {
        return "bank";
    }
    if has(q, &["صندوق", "نقد", "cash", "پارە"]) {
        return "cash";
    }
    if has(
        q,
        &[
            "مونده",
            "مانده",
            "مانده",
            "موجودی",
            "left",
            "stock",
            "ماوە",
            "کۆگا",
            "انبار",
        ],
    ) {
        return "item_stock";
    }
    if has(
        q,
        &["دریافت", "گرفتم", "گرفتیم", "وصول", "received", "وەرگرت"],
    ) {
        return "receipts";
    }
    if has(
        q,
        &["پرداخت", "دادم", "دادیم", "paid", "payments", "پارەدان"],
    ) {
        return "payments";
    }
    if has(q, &["آخرین", "اخیر", "last", "latest", "recent", "دوایین"]) && has(q, SALE)
    {
        return "last_sales";
    }
    if has(q, BUY) {
        return "purchases";
    }
    if has(q, SALE) || has(q, &["فاکتور", "invoice", "پسوولە"]) {
        return "sales";
    }
    if has(q, &["چند تا کالا", "تعداد کالا", "how many items"]) {
        return "item_count";
    }
    if has(q, &["چند مشتری", "تعداد مشتری", "how many customers"]) {
        return "people_count";
    }
    "unknown"
}

/// The period a question names; today for nothing.
pub fn period(question: &str) -> &'static str {
    let q = fold(question);
    let q = q.as_str();
    if has(q, &["دیروز", "yesterday", "دوێنێ"]) {
        "yesterday"
    } else if has(
        q,
        &[
            "ماه قبل",
            "ماه پیش",
            "ماه گذشته",
            "last month",
            "مانگی پێشوو",
            "مانگی ڕابردوو",
        ],
    ) {
        "last_month"
    } else if has(q, &["هفته", "week", "هەفتە"]) {
        "week"
    } else if has(q, &["ماه", "month", "مانگ"]) {
        "month"
    } else if has(q, &["سال", "امسال", "year", "ساڵ"]) {
        "year"
    } else {
        "today"
    }
}

/// First and last day of a named period ending today (`d`); weeks start on Saturday.
pub fn range(period: &str, d: Date, shamsi: bool) -> (Date, Date) {
    let month_start = |x: Date| {
        if shamsi {
            jalali::jalali_month_start(x)
        } else {
            x.replace_day(1).unwrap_or(x)
        }
    };
    match period {
        "yesterday" => (d - Duration::days(1), d - Duration::days(1)),
        "week" => {
            let back = (i64::from(d.weekday().number_days_from_monday()) + 2) % 7;
            (d - Duration::days(back), d)
        }
        "month" => (month_start(d), d),
        "last_month" => {
            let end = month_start(d) - Duration::days(1);
            (month_start(end), end)
        }
        "year" => {
            let start = if shamsi {
                let (y, _, _) = jalali::to_jalali(d);
                jalali::from_jalali(y, 1, 1).unwrap_or(d)
            } else {
                Date::from_ordinal_date(d.year(), 1).unwrap_or(d)
            };
            (start, d)
        }
        _ => (d, d),
    }
}

fn answer(key: &str, params: Value, rows: Vec<Value>, link: Option<String>) -> Value {
    json!({ "key": key, "params": params, "rows": rows, "link": link })
}

fn unknown() -> Value {
    answer("unknown", json!({}), Vec::new(), None)
}

fn amount_row(label: String, amount: i128, link: Option<String>) -> Value {
    json!({ "label": label, "amount": amount.to_string(), "link": link })
}

/// A list query: `label`, `amount` (minor units) or `qty`, and an optional `id` for the link.
async fn list(ctx: &Ctx, query: String, binds: &[String], path: &str) -> Result<Vec<Value>> {
    let mut tx = sql::read_tx(ctx).await?;
    let mut q = sqlx::query(sqlx::AssertSqlSafe(query));
    for b in binds {
        q = q.bind(b.clone());
    }
    let rows = q.fetch_all(tx.conn()).await?;
    tx.commit().await?;
    Ok(rows
        .iter()
        .map(|r| {
            let id: Option<String> = r.get("id");
            json!({
                "label": r.get::<Option<String>, _>("label").unwrap_or_default(),
                "amount": r.get::<Option<String>, _>("amount"),
                "qty": r.get::<Option<String>, _>("qty"),
                "date": r.get::<Option<String>, _>("date"),
                "link": id.filter(|_| !path.is_empty()).map(|i| format!("{path}{i}")),
            })
        })
        .collect())
}

/// Sum and count of one aggregate query (`n`, `c`).
async fn totals(ctx: &Ctx, query: String, binds: &[String]) -> Result<(i128, i128)> {
    let mut tx = sql::read_tx(ctx).await?;
    let mut q = sqlx::query(sqlx::AssertSqlSafe(query));
    for b in binds {
        q = q.bind(b.clone());
    }
    let row = q.fetch_one(tx.conn()).await?;
    tx.commit().await?;
    Ok((num(&row, "n"), num(&row, "c")))
}

/// The goods or person whose name (or a word of it, three letters or more) stands in the question.
/// Rows of (currency code, minor amount); an empty code is the base currency.
async fn priced(ctx: &Ctx, query: String, binds: &[String]) -> Result<Vec<(String, i128)>> {
    let mut tx = sql::read_tx(ctx).await?;
    let mut q = sqlx::query(sqlx::AssertSqlSafe(query));
    for b in binds {
        q = q.bind(b.clone());
    }
    let rows = q.fetch_all(tx.conn()).await?;
    tx.commit().await?;
    Ok(rows.iter().map(|r| (r.get("unit"), num(r, "n"))).collect())
}

/// `amount` of `unit` in the base currency at the company's rate of `day`; `None` without a rate.
async fn in_base(ctx: &Ctx, unit: &str, amount: i128, day: Date) -> Result<Option<i128>> {
    if unit.is_empty() {
        return Ok(Some(amount));
    }
    let day = util::fmt_date(day);
    let Some(rate) = sarbast_money::rates::table_rate(ctx, unit, &day, None).await? else {
        return Ok(None);
    };
    // A currency only priced in, never held, has no ledger unit yet: it gets the usual decimals.
    let scale = match st::find_one(ctx, "ledger", "unit", json!({ "code": unit })).await? {
        Some(u) => sarbast_money::rates::scale_of(ctx, st::id_of(&u)?).await?,
        None if crate::settings::SCALE_2.contains(&unit) => 2,
        None => 0,
    };
    let base_scale = match sarbast_money::common::base_unit(ctx).await? {
        Some(id) => sarbast_money::rates::scale_of(ctx, id).await?,
        None => 0,
    };
    Ok(sarbast_posting::fx::convert(
        amount, scale, rate, base_scale,
    ))
}

async fn named(ctx: &Ctx, app: &str, model: &str, q: &str) -> Result<Option<(String, String)>> {
    let t = sql::table(ctx, app, model)?;
    let norm = "replace(replace(replace(lower(x.name), 'ي', 'ی'), 'ك', 'ک'), chr(8204), ' ')";
    let query = format!(
        "select x.id::text as id, x.name as label from {t} x \
         cross join lateral (select coalesce(sum(length(w)), 0) as hit \
            from regexp_split_to_table({norm}, '\\s+') w \
            where length(w) >= 3 and position(' ' || w || ' ' in $1) > 0) h \
         where x.archived_at is null \
           and (h.hit > 0 or position(' ' || {norm} || ' ' in $1) > 0) \
         order by (position(' ' || {norm} || ' ' in $1) > 0) desc, h.hit desc, length(x.name) \
         limit 1"
    );
    let mut tx = sql::read_tx(ctx).await?;
    let row = sqlx::query(sqlx::AssertSqlSafe(query))
        .bind(format!(" {q} "))
        .fetch_optional(tx.conn())
        .await?;
    tx.commit().await?;
    Ok(row.map(|r| (r.get("id"), r.get("label"))))
}

/// Balance per party on a receivable or payable account, largest first. `sign` is 1 for what they
/// owe us and -1 for what we owe.
async fn owing(ctx: &Ctx, key: &str, sign: i8, limit: i64) -> Result<(i128, Vec<Value>)> {
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let a = sql::table(ctx, "ledger", "account")?;
    let p = sql::table(ctx, "party", "party")?;
    let inner = format!(
        "select p.id, p.name, {sign} * sum(l.base_debit_minor - l.base_credit_minor) as v \
         from {l} l join {e} e on e.id = l.entry join {a} a on a.id = l.account \
         join {p} p on p.id = l.party \
         where a.system_key = '{key}' and e.state in {states} \
           and e.archived_at is null and l.archived_at is null \
         group by p.id, p.name",
        states = sql::COUNTED_STATES
    );
    let (sum, _) = totals(
        ctx,
        format!("select coalesce(sum(v), 0)::text as n, '0' as c from ({inner}) t where v > 0"),
        &[],
    )
    .await?;
    let rows = list(
        ctx,
        format!(
            "select id::text as id, name as label, v::text as amount, null::text as qty, \
             null::text as date from ({inner}) t where v > 0 order by v desc, name limit {limit}"
        ),
        &[],
        "/contacts/",
    )
    .await?;
    Ok((sum, rows))
}

/// Posted invoices of one kind in a range: total, count and the rows (latest first).
async fn invoices(ctx: &Ctx, kind: &str, from: Date, to: Date) -> Result<(i128, i128, Vec<Value>)> {
    let inv = sql::table(ctx, "trade", "invoice")?;
    let p = sql::table(ctx, "party", "party")?;
    let filter = format!(
        "i.kind::text = '{kind}' and i.state::text = 'posted' and i.archived_at is null \
         and i.\"date\" between $1::date and $2::date"
    );
    let binds = [util::fmt_date(from), util::fmt_date(to)];
    let (sum, count) = totals(
        ctx,
        format!(
            "select coalesce(sum(i.total_minor), 0)::text as n, count(*)::text as c \
             from {inv} i where {filter}"
        ),
        &binds,
    )
    .await?;
    let path = if kind == "purchase" {
        "/purchases/"
    } else {
        "/sales/"
    };
    let rows = list(
        ctx,
        format!(
            "select i.id::text as id, concat_ws(' · ', i.number, p.name) as label, \
             i.total_minor::text as amount, null::text as qty, i.\"date\"::text as date \
             from {inv} i left join {p} p on p.id = i.party where {filter} \
             order by i.\"date\" desc, i.number desc limit {ROWS}"
        ),
        &binds,
        path,
    )
    .await?;
    Ok((sum, count, rows))
}

/// Stock-tracked items with their quantity on hand, filtered and ordered by `tail`.
fn stock_sql(ctx: &Ctx) -> Result<String> {
    let it = sql::table(ctx, "stock", "item")?;
    let mv = sql::table(ctx, "stock", "stock_move")?;
    Ok(format!(
        "select it.id, it.name, it.reorder_level, it.cost_minor, coalesce((select sum(case when \
         m.direction::text = 'in' then m.qty else -m.qty end) from {mv} m where m.item = it.id \
         and m.state::text = 'posted' and m.archived_at is null), 0) as q \
         from {it} it where it.archived_at is null and it.active and it.track_stock"
    ))
}

async fn stock_rows(ctx: &Ctx, filter: &str) -> Result<(i128, Vec<Value>)> {
    let base = stock_sql(ctx)?;
    let (_, count) = totals(
        ctx,
        format!("select '0' as n, count(*)::text as c from ({base}) t where {filter}"),
        &[],
    )
    .await?;
    let rows = list(
        ctx,
        format!(
            "select id::text as id, name as label, null::text as amount, \
             trim_scale(q)::text as qty, null::text as date from ({base}) t where {filter} \
             order by q, name limit {ROWS}"
        ),
        &[],
        "",
    )
    .await?;
    Ok((count, rows))
}

/// Cheques still to be settled, due from today to `days` ahead (overdue ones included).
async fn cheques(ctx: &Ctx, direction: &str, to: Date) -> Result<(i128, i128, Vec<Value>)> {
    let c = sql::table(ctx, "money", "cheque")?;
    let p = sql::table(ctx, "party", "party")?;
    let open = if direction == "received" {
        "('on_hand','deposited')"
    } else {
        "('issued')"
    };
    let filter = format!(
        "c.direction::text = '{direction}' and c.status::text in {open} \
         and c.archived_at is null and c.due_date <= $1::date"
    );
    let binds = [util::fmt_date(to)];
    let (sum, count) = totals(
        ctx,
        format!(
            "select coalesce(sum(coalesce(c.base_minor, c.amount_minor)), 0)::text as n, \
             count(*)::text as c from {c} c where {filter}"
        ),
        &binds,
    )
    .await?;
    let rows = list(
        ctx,
        format!(
            "select null::text as id, concat_ws(' · ', p.name, c.number) as label, \
             coalesce(c.base_minor, c.amount_minor)::text as amount, null::text as qty, \
             c.due_date::text as date from {c} c left join {p} p on p.id = c.party \
             where {filter} order by c.due_date limit {ROWS}"
        ),
        &binds,
        "",
    )
    .await?;
    Ok((sum, count, rows))
}

/// `sb_setup.assistant.ask`.
pub async fn ask(ctx: &Ctx, input: &Value) -> Result<Value> {
    if !sarbast_posting::shop_roles::shop_edition(ctx).await? {
        return crate::assistant_classic::ask(ctx, input).await;
    }
    let question = input.get("question").and_then(Value::as_str).unwrap_or("");
    let q = fold(question);
    let d = sarbast_ledger::close::business_date(ctx).await?;
    let shamsi = util::company(ctx)
        .await?
        .is_some_and(|c| st::str_of(&c, "calendar") != Some("gregorian"));
    let mut kind = topic(question);
    let p = period(question);
    let (from, to) = range(p, d, shamsi);

    // A named person or item decides questions that could be about one or about everything.
    let mut person = None;
    if kind == "person_or_receivable" || kind == "unknown" {
        person = named(ctx, "party", "party", &q).await?;
        kind = match (&person, kind) {
            (Some(_), _) => "person",
            (None, "unknown") => "unknown",
            _ => "receivable",
        };
    }
    let mut item = None;
    if matches!(kind, "item_stock" | "item_price" | "unknown") {
        item = named(ctx, "stock", "item", &q).await?;
        if item.is_some() && kind == "unknown" {
            kind = "item_stock";
        }
    }

    let period_params = |amount: i128, count: i128| json!({ "amount": amount.to_string(), "count": count.to_string(), "period": p });
    Ok(match kind {
        "sales" | "last_sales" => {
            let (from, to) = if kind == "last_sales" {
                (Date::MIN, d)
            } else {
                (from, to)
            };
            let from = from.max(d - Duration::days(3650));
            let (sum, count, rows) = invoices(ctx, "sale", from, to).await?;
            let key = if kind == "sales" && p == "today" {
                "sales_today"
            } else {
                kind
            };
            answer(key, period_params(sum, count), rows, Some("/sales".into()))
        }
        "purchases" => {
            let (sum, count, rows) = invoices(ctx, "purchase", from, to).await?;
            answer(
                "purchases",
                period_params(sum, count),
                rows,
                Some("/purchases".into()),
            )
        }
        "profit" | "expenses" => {
            let accounts =
                sums(ctx, Some(&util::fmt_date(from)), Some(&util::fmt_date(to))).await?;
            let income: i128 = accounts
                .iter()
                .filter(|a| desk::is_revenue(a))
                .map(|a| a.balance())
                .sum();
            let mut spent: Vec<_> = accounts
                .iter()
                .filter(|a| !a.is_group && a.kind == "expense" && a.balance() != 0)
                // What the sold goods cost is part of the profit, not a shop expense.
                .filter(|a| kind == "profit" || a.system_key.as_deref() != Some("cogs"))
                .collect();
            spent.sort_by_key(|a| -a.balance());
            let cost: i128 = spent.iter().map(|a| a.balance()).sum();
            let rows: Vec<Value> = spent
                .iter()
                .take(ROWS as usize)
                .map(|a| amount_row(a.name.clone(), a.balance(), None))
                .collect();
            if kind == "profit" {
                answer(
                    "profit",
                    json!({
                        "amount": (income - cost).to_string(),
                        "income": income.to_string(),
                        "cost": cost.to_string(),
                        "period": p,
                    }),
                    rows,
                    Some("/reports".into()),
                )
            } else {
                answer(
                    "expenses",
                    json!({ "amount": cost.to_string(), "period": p }),
                    rows,
                    Some("/expenses".into()),
                )
            }
        }
        "receipts" | "payments" => {
            let pay = sql::table(ctx, "money", "payment")?;
            let pt = sql::table(ctx, "party", "party")?;
            let way = if kind == "receipts" {
                "receipt"
            } else {
                "payment"
            };
            let filter = format!(
                "m.kind::text = '{way}' and m.state::text = 'posted' and m.archived_at is null \
                 and m.\"date\" between $1::date and $2::date"
            );
            let binds = [util::fmt_date(from), util::fmt_date(to)];
            let (sum, count) = totals(
                ctx,
                format!(
                    "select coalesce(sum(coalesce(m.base_minor, m.amount_minor)), 0)::text as n, \
                     count(*)::text as c from {pay} m where {filter}"
                ),
                &binds,
            )
            .await?;
            let rows = list(
                ctx,
                format!(
                    "select null::text as id, concat_ws(' · ', m.number, p.name) as label, \
                     coalesce(m.base_minor, m.amount_minor)::text as amount, null::text as qty, \
                     m.\"date\"::text as date from {pay} m left join {pt} p on p.id = m.party \
                     where {filter} order by m.\"date\" desc, m.number desc limit {ROWS}"
                ),
                &binds,
                "",
            )
            .await?;
            answer(kind, period_params(sum, count), rows, Some("/money".into()))
        }
        "cash" | "bank" => {
            let cash = util::money_accounts(ctx, true).await?;
            let all = util::money_accounts(ctx, false).await?;
            let accounts = sums(ctx, None, Some(&util::fmt_date(d))).await?;
            let held: Vec<_> = accounts
                .iter()
                .filter(|a| !a.is_group && all.contains(&a.id))
                .filter(|a| cash.contains(&a.id) == (kind == "cash"))
                .collect();
            let sum: i128 = held.iter().map(|a| a.balance()).sum();
            let rows = held
                .iter()
                .map(|a| amount_row(a.name.clone(), a.balance(), None))
                .collect();
            answer(
                kind,
                json!({ "amount": sum.to_string() }),
                rows,
                Some("/money".into()),
            )
        }
        "top_debtor" | "receivable" => {
            let (sum, rows) = owing(ctx, "ar", 1, ROWS).await?;
            match rows.first() {
                Some(top) => {
                    let params = if kind == "top_debtor" {
                        json!({ "name": top["label"], "amount": top["amount"] })
                    } else {
                        json!({ "amount": sum.to_string() })
                    };
                    let link = if kind == "top_debtor" {
                        top["link"].as_str().map(str::to_string)
                    } else {
                        Some("/contacts".into())
                    };
                    answer(kind, params, rows.clone(), link)
                }
                None => unknown(),
            }
        }
        "top_creditor" | "payable" => {
            let (sum, rows) = owing(ctx, "ap", -1, ROWS).await?;
            answer(
                "payable",
                json!({ "amount": sum.to_string() }),
                rows,
                Some("/contacts".into()),
            )
        }
        "person" => {
            let Some((id, name)) = person else {
                return Ok(unknown());
            };
            let l = sql::table(ctx, "ledger", "journal_line")?;
            let e = sql::table(ctx, "ledger", "journal_entry")?;
            let a = sql::table(ctx, "ledger", "account")?;
            let (net, _) = totals(
                ctx,
                format!(
                    "select coalesce(sum(l.base_debit_minor - l.base_credit_minor), 0)::text as n, \
                     '0' as c from {l} l join {e} e on e.id = l.entry join {a} a on a.id = l.account \
                     where l.party::text = $1 and a.system_key in ('ar', 'ap') and e.state in {states} \
                     and e.archived_at is null and l.archived_at is null",
                    states = sql::COUNTED_STATES
                ),
                std::slice::from_ref(&id),
            )
            .await?;
            let key = match net {
                n if n > 0 => "person_owes",
                n if n < 0 => "person_owed",
                _ => "person_settled",
            };
            answer(
                key,
                json!({ "name": name, "amount": net.abs().to_string() }),
                Vec::new(),
                Some(format!("/contacts/{id}")),
            )
        }
        "item_stock" => match item {
            Some((id, name)) => {
                let base = stock_sql(ctx)?;
                let rows = list(
                    ctx,
                    format!(
                        "select id::text as id, name as label, null::text as amount, \
                         trim_scale(q)::text as qty, null::text as date from ({base}) t \
                         where id::text = $1"
                    ),
                    &[id],
                    "",
                )
                .await?;
                match rows.first() {
                    Some(r) => answer(
                        "item_stock",
                        json!({ "name": name, "count": r["qty"] }),
                        Vec::new(),
                        Some("/stock".into()),
                    ),
                    None => unknown(),
                }
            }
            None => unknown(),
        },
        "item_price" => match item {
            Some((id, name)) => {
                let it = sql::table(ctx, "stock", "item")?;
                let rows = priced(
                    ctx,
                    format!(
                        "select coalesce(price_unit::text, '') as unit, \
                         coalesce(sale_price_minor, 0)::text as n from {it} where id::text = $1"
                    ),
                    &[id],
                )
                .await?;
                let (unit, price) = rows.into_iter().next().unwrap_or_default();
                let (key, params) = match in_base(ctx, &unit, price, d).await? {
                    Some(v) => (
                        "item_price",
                        json!({ "name": name, "amount": v.to_string() }),
                    ),
                    None => ("item_price_no_rate", json!({ "name": name, "unit": unit })),
                };
                answer(key, params, Vec::new(), Some("/items".into()))
            }
            None => unknown(),
        },
        "low_stock" => {
            let (count, rows) =
                stock_rows(ctx, "q <= greatest(coalesce(reorder_level, 0), 0)").await?;
            answer(
                "low_stock",
                json!({ "count": count.to_string() }),
                rows,
                Some("/stock".into()),
            )
        }
        "out_of_stock" => {
            let (count, rows) = stock_rows(ctx, "q <= 0").await?;
            answer(
                "out_of_stock",
                json!({ "count": count.to_string() }),
                rows,
                Some("/stock".into()),
            )
        }
        "stock_value" => {
            let base = stock_sql(ctx)?;
            let it = sql::table(ctx, "stock", "item")?;
            let rows = priced(
                ctx,
                format!(
                    "select coalesce(i.cost_unit::text, '') as unit, \
                     coalesce(round(sum(greatest(t.q, 0) * coalesce(t.cost_minor, 0))), 0)::text \
                     as n from ({base}) t join {it} i on i.id = t.id group by 1 order by 1"
                ),
                &[],
            )
            .await?;
            let mut value = 0;
            let mut missing = Vec::new();
            for (unit, amount) in rows {
                match in_base(ctx, &unit, amount, d).await? {
                    Some(v) => value += v,
                    None => missing.push(unit),
                }
            }
            let (key, params) = if missing.is_empty() {
                ("stock_value", json!({ "amount": value.to_string() }))
            } else {
                (
                    "stock_value_partial",
                    json!({ "amount": value.to_string(), "unit": missing.join(", ") }),
                )
            };
            answer(key, params, Vec::new(), Some("/stock".into()))
        }
        "best_items" | "unsold" | "best_customers" => {
            let inv = sql::table(ctx, "trade", "invoice")?;
            let line = sql::table(ctx, "trade", "invoice_line")?;
            let it = sql::table(ctx, "stock", "item")?;
            let pt = sql::table(ctx, "party", "party")?;
            // "Best" over today says little; without a named period it means the last thirty days.
            let (from, to) = if p == "today" {
                (d - Duration::days(30), d)
            } else {
                (from, to)
            };
            let sold = "i.kind::text = 'sale' and i.state::text = 'posted' \
                        and i.archived_at is null and i.\"date\" between $1::date and $2::date";
            let query = match kind {
                "best_items" => format!(
                    "select null::text as id, it.name as label, sum(l.line_total_minor)::text as amount, \
                     trim_scale(sum(l.qty))::text as qty, null::text as date from {line} l \
                     join {inv} i on i.id = l.invoice join {it} it on it.id = l.item \
                     where {sold} and l.archived_at is null group by it.id, it.name \
                     order by sum(l.line_total_minor) desc limit {ROWS}"
                ),
                "best_customers" => format!(
                    "select p.id::text as id, p.name as label, sum(i.total_minor)::text as amount, \
                     null::text as qty, null::text as date from {inv} i join {pt} p on p.id = i.party \
                     where {sold} group by p.id, p.name order by sum(i.total_minor) desc limit {ROWS}"
                ),
                _ => format!(
                    "select null::text as id, it.name as label, null::text as amount, \
                     null::text as qty, null::text as date from {it} it where it.archived_at is null \
                     and it.active and it.track_stock and not exists (select 1 from {line} l \
                     join {inv} i on i.id = l.invoice where l.item = it.id and {sold}) \
                     order by it.name limit {ROWS}"
                ),
            };
            let path = if kind == "best_customers" {
                "/contacts/"
            } else {
                ""
            };
            let rows = list(
                ctx,
                query,
                &[util::fmt_date(from), util::fmt_date(to)],
                path,
            )
            .await?;
            answer(
                kind,
                json!({ "count": rows.len().to_string() }),
                rows,
                Some("/reports".into()),
            )
        }
        "cheques_due" | "cheques_pay" => {
            let direction = if kind == "cheques_due" {
                "received"
            } else {
                "issued"
            };
            let days = if p == "month" { 30 } else { 7 };
            let (sum, count, rows) = cheques(ctx, direction, d + Duration::days(days)).await?;
            answer(
                kind,
                json!({ "amount": sum.to_string(), "count": count.to_string() }),
                rows,
                Some("/cheques".into()),
            )
        }
        "instalments_due" => {
            let i = sql::table(ctx, "money", "instalment")?;
            let plan = sql::table(ctx, "money", "instalment_plan")?;
            let pt = sql::table(ctx, "party", "party")?;
            let filter = "i.state::text = 'open' and i.archived_at is null \
                          and i.due_date <= $1::date";
            let left = "(i.principal_minor + i.interest_minor - coalesce(i.paid_part_minor, 0) \
                        - coalesce(i.returned_minor, 0))";
            let binds = [util::fmt_date(d + Duration::days(7))];
            let (sum, count) = totals(
                ctx,
                format!(
                    "select coalesce(sum({left}), 0)::text as n, count(*)::text as c from {i} i \
                     where {filter}"
                ),
                &binds,
            )
            .await?;
            let rows = list(
                ctx,
                format!(
                    "select null::text as id, concat_ws(' · ', p.name, pl.invoice_number) as label, \
                     {left}::text as amount, null::text as qty, i.due_date::text as date from {i} i \
                     join {plan} pl on pl.id = i.plan left join {pt} p on p.id = pl.party \
                     where {filter} order by i.due_date limit {ROWS}"
                ),
                &binds,
                "",
            )
            .await?;
            answer(
                "instalments_due",
                json!({ "amount": sum.to_string(), "count": count.to_string() }),
                rows,
                Some("/instalments".into()),
            )
        }
        "unpaid_invoices" => {
            let inv = sql::table(ctx, "trade", "invoice")?;
            let pt = sql::table(ctx, "party", "party")?;
            let filter = "i.kind::text = 'sale' and i.state::text = 'posted' \
                          and i.archived_at is null and i.total_minor > coalesce(i.paid_minor, 0)";
            let (sum, count) = totals(
                ctx,
                format!(
                    "select coalesce(sum(i.total_minor - coalesce(i.paid_minor, 0)), 0)::text as n, \
                     count(*)::text as c from {inv} i where {filter}"
                ),
                &[],
            )
            .await?;
            let rows = list(
                ctx,
                format!(
                    "select i.id::text as id, concat_ws(' · ', i.number, p.name) as label, \
                     (i.total_minor - coalesce(i.paid_minor, 0))::text as amount, null::text as qty, \
                     i.\"date\"::text as date from {inv} i left join {pt} p on p.id = i.party \
                     where {filter} order by i.\"date\" limit {ROWS}"
                ),
                &[],
                "/sales/",
            )
            .await?;
            answer(
                "unpaid_invoices",
                json!({ "amount": sum.to_string(), "count": count.to_string() }),
                rows,
                Some("/sales".into()),
            )
        }
        "item_count" | "people_count" => {
            let (app, model, link) = if kind == "item_count" {
                ("stock", "item", "/items")
            } else {
                ("party", "party", "/contacts")
            };
            let t = sql::table(ctx, app, model)?;
            let (_, count) = totals(
                ctx,
                format!("select '0' as n, count(*)::text as c from {t} where archived_at is null"),
                &[],
            )
            .await?;
            answer(
                kind,
                json!({ "count": count.to_string() }),
                Vec::new(),
                Some(link.into()),
            )
        }
        _ => unknown(),
    })
}

#[cfg(test)]
mod tests {
    use super::{period, range, topic};
    use time::{Date, Month};

    fn day(m: u8, d: u8) -> Date {
        Date::from_calendar_date(2026, Month::try_from(m).expect("month"), d).expect("date")
    }

    #[test]
    fn questions_route_to_their_kind() {
        for (q, kind) in [
            ("امروز چقدر فروختم؟", "sales"),
            ("فروش این ماه", "sales"),
            ("دیروز چقدر خرید کردم", "purchases"),
            ("سود این ماه", "profit"),
            ("هزینه‌های این هفته", "expenses"),
            ("کی بیشتر از همه بدهکاره؟", "top_debtor"),
            ("به کی بیشتر از همه بدهکارم", "top_creditor"),
            ("چقدر بدهکارم", "payable"),
            ("حساب احمدی", "person_or_receivable"),
            ("از قابلمه چند تا مونده؟", "item_stock"),
            ("قیمت قابلمه چنده", "item_price"),
            ("چی تموم شده", "out_of_stock"),
            ("کدوم کالاها کم شده", "low_stock"),
            ("ارزش موجودی انبار", "stock_value"),
            ("پرفروش‌ترین کالا", "best_items"),
            ("بهترین مشتری‌ها", "best_customers"),
            ("کالاهای راکد", "unsold"),
            ("چک‌های هفته بعد", "cheques_due"),
            ("چک‌هایی که باید پرداخت کنم", "cheques_pay"),
            ("قسط‌های این هفته", "instalments_due"),
            ("فاکتورهای تسویه نشده", "unpaid_invoices"),
            ("موجودی صندوق", "cash"),
            ("موجودی بانک", "bank"),
            ("امروز چقدر دریافت داشتم", "receipts"),
            ("امروز چقدر پرداخت کردم", "payments"),
            ("آخرین فروش‌ها", "last_sales"),
            ("ئەمڕۆ چەندم فرۆشت", "sales"),
            ("قازانجی ئەم مانگە", "profit"),
            ("کێ زۆرترین قەرزی هەیە", "top_debtor"),
            ("چەکەکانی هەفتەی داهاتوو", "cheques_due"),
            ("خەرجی ئەمڕۆ", "expenses"),
            ("How much CASH do we have", "cash"),
            ("low stock items", "low_stock"),
            ("hello there", "unknown"),
        ] {
            assert_eq!(topic(q), kind, "{q}");
        }
    }

    #[test]
    fn periods_start_on_the_right_day() {
        assert_eq!(period("فروش دیروز"), "yesterday");
        assert_eq!(period("سود ماه پیش"), "last_month");
        assert_eq!(period("سود این ماه"), "month");
        // 2026-03-25 is 5 Farvardin 1405, a Wednesday; that week began on Saturday the 21st.
        let d = day(3, 25);
        assert_eq!(range("week", d, true), (day(3, 21), d));
        assert_eq!(range("month", d, true), (day(3, 21), d));
        assert_eq!(range("month", d, false), (day(3, 1), d));
        assert_eq!(range("last_month", d, false), (day(2, 1), day(2, 28)));
    }
}
