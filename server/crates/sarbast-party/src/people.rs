//! The people screens of the Sales & Inventory edition: the paged list with its tabs and totals,
//! one person's card and papers, the debtors and creditors report, the follow-up list and the next
//! code. Everything is summed and paged in SQL.

use std::collections::HashMap;

use sarbast_posting::{sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::party;
use crate::search::{fold, kind_sql, like_escape};
use crate::util::{base_unit_code, field_err, money, text};

/// Days after which a debt with no due date of its own counts as overdue.
const GRACE_DAYS: i32 = 30;
/// A person's own payment habit counts from this many payments.
const HABIT_PAYMENTS: i64 = 3;
const PAGE_MAX: i64 = 100;

fn date_input(input: &Value, key: &str) -> Result<Option<String>> {
    match text(input, key) {
        Some(d) => sarbast_posting::posting::check_date(&d)
            .map(Some)
            .map_err(|_| field_err(key, "validation", "a date is YYYY-MM-DD")),
        None => Ok(None),
    }
}

async fn as_of(ctx: &Ctx, input: &Value) -> Result<String> {
    Ok(match date_input(input, "as_of")? {
        Some(d) => d,
        None => sarbast_posting::clock::today(ctx).await?,
    })
}

fn page(input: &Value) -> (i64, i64) {
    let n = |k: &str, d: i64| input.get(k).and_then(Value::as_i64).unwrap_or(d);
    (n("limit", 50).clamp(1, PAGE_MAX), n("offset", 0).max(0))
}

fn num(s: &str) -> i128 {
    s.parse().unwrap_or(0)
}

/// The counted receivable and payable lines of parties, as the `from ... where` of a query.
fn party_lines(ctx: &Ctx, join: &str) -> Result<String> {
    let jl = sql::table(ctx, "ledger", "journal_line")?;
    let je = sql::table(ctx, "ledger", "journal_entry")?;
    let acc = sql::table(ctx, "ledger", "account")?;
    let un = sql::table(ctx, "ledger", "unit")?;
    Ok(format!(
        "from {jl} l join {je} e on e.id = l.entry join {acc} a on a.id = l.account \
         join {un} u on u.id = l.unit {join} \
         where l.party is not null and l.archived_at is null and e.archived_at is null \
           and e.state in {states} and a.system_key in {accounts}",
        states = sql::COUNTED_STATES,
        accounts = party::shown_accounts(ctx)
    ))
}

/// `sb_party.party.page` `{q?, tab?, sort?, kind?, group?, hidden?, limit?, offset?}` -> one page of
/// the contact list, the number in every tab and what is owed per currency. A contact is in "they
/// owe us" when any currency is in our favour and in "we owe" when any is in theirs; the currencies
/// are never added together.
pub async fn list_page(ctx: &Ctx, input: Value) -> Result<Value> {
    crate::search::ensure_norms(ctx).await?;
    let tab = match text(&input, "tab").as_deref().unwrap_or("all") {
        "all" => "true",
        "owes_us" => "owes",
        "we_owe" => "we",
        "settled" => "not owes and not we",
        _ => return Err(field_err("tab", "validation", "unknown tab")),
    };
    let order = match text(&input, "sort").as_deref().unwrap_or("debt") {
        // the book value at the frozen rates only ranks; it is never shown as a sum
        "debt" => "rank desc, name_norm, code",
        "name" => "name_norm, code",
        "code" => "code",
        "newest" => "created_at desc, code",
        _ => return Err(field_err("sort", "validation", "unknown order")),
    };
    let (limit, offset) = page(&input);
    let words: Vec<String> = fold(&text(&input, "q").unwrap_or_default())
        .split(' ')
        .filter(|w| !w.is_empty())
        .map(|w| format!("%{}%", like_escape(w)))
        .collect();
    let group = text(&input, "group");
    let pt = sql::table(ctx, "party", "party")?;
    let mut cond = vec!["p.archived_at is null".to_string(), kind_sql(&input)?];
    if !input
        .get("hidden")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        // a hidden person with money still open stays, so the totals match the debts report
        cond.push("(coalesce(p.active, true) or per.party is not null)".into());
    }
    cond.extend(crate::search::shown(ctx));
    cond.push("($1::text is null or p.group_name = $1)".into());
    cond.push(
        "not exists (select 1 from unnest($2::text[]) w where not \
         (coalesce(p.search_norm, '') like w or lower(p.code) like w))"
            .into(),
    );
    let with = format!(
        "with bal as (select l.party, u.code::text as unit, \
             sum(l.debit_minor - l.credit_minor) as m, \
             sum(l.base_debit_minor - l.base_credit_minor) as b {lines} \
             group by l.party, u.code having sum(l.debit_minor - l.credit_minor) <> 0), \
         per as (select party, bool_or(m > 0) as owes, bool_or(m < 0) as we, sum(abs(b)) as rank \
             from bal group by party), \
         who as (select p.id, p.code, coalesce(p.name_norm, '') as name_norm, \
             coalesce(per.owes, false) as owes, coalesce(per.we, false) as we, \
             coalesce(per.rank, 0) as rank, p.created_at \
             from {pt} p left join per on per.party = p.id where {cond}) ",
        lines = party_lines(ctx, "")?,
        cond = cond.join(" and ")
    );

    let mut tx = sql::read_tx(ctx).await?;
    sqlx::query("set local enable_nestloop = off")
        .execute(tx.conn())
        .await?;
    let counts: (i64, i64, i64, i64) = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "{with} select count(*), count(*) filter (where owes), count(*) filter (where we), \
         count(*) filter (where not owes and not we) from who"
    )))
    .bind(&group)
    .bind(&words)
    .fetch_one(tx.conn())
    .await?;
    let ids: Vec<(Uuid,)> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "{with} select id from who where {tab} order by {order} limit {limit} offset {offset}"
    )))
    .bind(&group)
    .bind(&words)
    .fetch_all(tx.conn())
    .await?;
    let sums: Vec<(String, String, String)> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "{with} select bal.unit, coalesce(sum(m) filter (where m > 0), 0)::text, \
         coalesce(-sum(m) filter (where m < 0), 0)::text \
         from bal join who on who.id = bal.party group by bal.unit order by bal.unit"
    )))
    .bind(&group)
    .bind(&words)
    .fetch_all(tx.conn())
    .await?;
    let groups: Vec<(String,)> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "select distinct group_name::text from {pt} p \
         where archived_at is null and coalesce(group_name, '') <> '' and {who} order by 1",
        who = crate::search::shown(ctx).unwrap_or_else(|| "true".into())
    )))
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;

    let base = base_unit_code(ctx).await?;
    let ids: Vec<Uuid> = ids.into_iter().map(|r| r.0).collect();
    let cells = party::shown_balances(ctx, Some(&ids), None).await?;
    let mut rows = Vec::with_capacity(ids.len());
    for id in &ids {
        let r = st::get(ctx, "party", "party", *id).await?;
        let mine = cells.get(id);
        let b = mine.and_then(|m| m.get(&base)).copied().unwrap_or(0);
        let mut v = party::to_ui(&r, &base, b);
        v["balances"] = mine.map_or(json!([]), |m| json!(party::cells_json(&base, m)));
        rows.push(v);
    }

    let mut sums = sums;
    sums.sort_by_key(|s| (s.0 != base, s.0.clone()));
    let side = |pick: fn(&(String, String, String)) -> &str| -> Vec<Value> {
        sums.iter()
            .filter(|s| num(pick(s)) != 0)
            .map(|s| money(&s.0, num(pick(s))))
            .collect()
    };
    let total = match tab {
        "owes" => counts.1,
        "we" => counts.2,
        "true" => counts.0,
        _ => counts.3,
    };
    Ok(json!({
        "rows": rows,
        "total": total,
        "counts": { "all": counts.0, "owes_us": counts.1, "we_owe": counts.2, "settled": counts.3 },
        "owes_us": side(|s| &s.1),
        // the sum of what the shop owes is the owner's
        "we_owe": if sarbast_posting::shop_roles::restricted(ctx) { vec![] } else { side(|s| &s.2) },
        "groups": groups.into_iter().map(|g| g.0).collect::<Vec<_>>(),
    }))
}

/// `sb_party.party.next_code` `{kind?}` -> `{code}`: the code the next person of this kind gets.
/// Nothing is reserved.
pub async fn next_code(ctx: &Ctx, input: Value) -> Result<Value> {
    let kind = text(&input, "kind");
    let kind = kind.as_deref().unwrap_or("customer");
    if sarbast_posting::shop_roles::restricted(ctx) && kind == "supplier" {
        return Err(party::customers_refusal());
    }
    let prefix = party::prefix_of(kind);
    let pt = sql::table(ctx, "party", "party")?;
    let mut tx = sql::read_tx(ctx).await?;
    let max: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "select coalesce(max(substr(code, 3)::bigint), 0) from {pt} \
         where code ~ ('^' || $1 || '[0-9]{{1,15}}$')"
    )))
    .bind(prefix)
    .fetch_one(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(json!({ "code": format!("{prefix}{:04}", max + 1) }))
}

fn party_id(input: &Value) -> Result<Uuid> {
    text(input, "id")
        .and_then(|s| Uuid::parse_str(&s).ok())
        .ok_or_else(|| field_err("id", "validation", "`id` must be a party id"))
}

/// Money per unit, base first, zero cells left out.
fn cells(base: &str, rows: impl Iterator<Item = (String, i128)>) -> Vec<Value> {
    let map: HashMap<String, i128> = rows.filter(|(_, n)| *n != 0).collect();
    party::cells_json(base, &map)
}

/// The invoices and the money a caller sees on a contact, as conditions on their `kind`: a
/// restricted shop role gets the sales side only (a "both" contact also has purchases).
fn shown_papers(ctx: &Ctx) -> (&'static str, &'static str) {
    if sarbast_posting::shop_roles::restricted(ctx) {
        ("kind in ('sale', 'sale_return')", "kind = 'receipt'")
    } else {
        ("true", "kind is not null")
    }
}

/// `sb_party.party.card` `{id}` -> what the shop knows about one person at a glance.
pub async fn card(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = party_id(&input)?;
    party::customers_only(ctx, id).await?;
    let (sold, taken) = shown_papers(ctx);
    let inv = sql::table(ctx, "trade", "invoice")?;
    let pay = sql::table(ctx, "money", "payment")?;
    let un = sql::table(ctx, "ledger", "unit")?;
    let mut tx = sql::read_tx(ctx).await?;
    let counts: Vec<(String, i64)> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "select kind::text, count(*) from {inv} where party = $1 and archived_at is null \
         and state = 'posted' and replaced_by is null and {sold} group by kind"
    )))
    .bind(id)
    .fetch_all(tx.conn())
    .await?;
    let paid: Vec<(String, String, String)> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "select p.kind::text, u.code::text, sum(p.amount_minor)::text \
         from {pay} p join {un} u on u.id = p.unit \
         where p.party = $1 and p.archived_at is null and p.state = 'posted' and p.{taken} \
         group by p.kind, u.code"
    )))
    .bind(id)
    .fetch_all(tx.conn())
    .await?;
    let last: Option<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "select max(d)::text from ( \
           select date as d from {inv} where party = $1 and archived_at is null and state = 'posted' \
             and {sold} \
           union all \
           select date from {pay} where party = $1 and archived_at is null and state = 'posted' \
             and {taken}) x"
    )))
    .bind(id)
    .fetch_one(tx.conn())
    .await?;
    tx.commit().await?;

    let base = base_unit_code(ctx).await?;
    let today = sarbast_posting::clock::today(ctx).await?;
    let habit = habits(ctx, &today, &[id]).await?.remove(&id);
    let side = |kind: &str| {
        cells(
            &base,
            paid.iter()
                .filter(|p| p.0 == kind)
                .map(|p| (p.1.clone(), num(&p.2))),
        )
    };
    let count = |k: &str| counts.iter().find(|c| c.0 == k).map_or(0, |c| c.1);
    Ok(json!({
        "invoices": {
            "sale": count("sale"), "purchase": count("purchase"),
            "sale_return": count("sale_return"), "purchase_return": count("purchase_return"),
        },
        "received": side("receipt"),
        "paid": side("payment"),
        "last_visit": last,
        "avg_pay_days": habit.as_ref().map(|h| h.days),
        "payments": habit.map_or(0, |h| h.payments),
    }))
}

struct Habit {
    days: i64,
    payments: i64,
}

/// How long each person takes to pay: the debts are paid oldest first, and the days between a debt
/// and the money that covered it are averaged by the amount covered.
async fn habits(ctx: &Ctx, as_of: &str, only: &[Uuid]) -> Result<HashMap<Uuid, Habit>> {
    let q = format!(
        "with ln as (select l.party, l.unit, l.id, e.date, e.created_at, e.source_kind, \
             l.debit_minor as d, l.credit_minor as c, l.base_debit_minor as bd {lines} \
             and e.state <> 'reversed' and e.reverses is null and e.date <= $1::date \
             and l.party = any($2)), \
         debt as (select party, unit, date, d, bd, sum(d) over w as hi from ln where d > 0 \
             window w as (partition by party, unit order by date, created_at, id)), \
         paid as (select party, unit, id, date, source_kind, c, sum(c) over w as hi \
             from ln where c > 0 \
             window w as (partition by party, unit order by date, created_at, id)) \
         select x.party, \
             round(sum(greatest(p.date - x.date, 0) * k.n * x.bd / x.d) \
                 / nullif(sum(k.n * x.bd / x.d), 0))::bigint, \
             count(distinct p.id) \
         from debt x join paid p on p.party = x.party and p.unit = x.unit \
             and p.hi > x.hi - x.d and p.hi - p.c < x.hi \
         cross join lateral (select least(x.hi, p.hi) - greatest(x.hi - x.d, p.hi - p.c) as n) k \
         where p.source_kind like 'money.%' \
         group by x.party",
        lines = party_lines(ctx, "")?
    );
    let mut tx = sql::read_tx(ctx).await?;
    let rows: Vec<(Uuid, Option<i64>, i64)> = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .bind(as_of)
        .bind(only.to_vec())
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    Ok(rows
        .into_iter()
        .filter_map(|(p, days, payments)| {
            Some((
                p,
                Habit {
                    days: days?,
                    payments,
                },
            ))
        })
        .collect())
}

/// `sb_party.party.documents` `{id, kind?, status?, from?, to?, limit?, offset?}` -> the invoices,
/// returns, receipts and payments of one person, newest first. `status` is a document state, or how
/// far a sale or purchase is paid: `unpaid`, `partial`, `paid`, `overdue`. A restricted shop role
/// sees a customer's sales, returns and money taken from them, never what was bought or paid out.
pub async fn documents(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = party_id(&input)?;
    party::customers_only(ctx, id).await?;
    let (sold, taken) = shown_papers(ctx);
    let kind = text(&input, "kind");
    let status = text(&input, "status");
    let from = date_input(&input, "from")?;
    let to = date_input(&input, "to")?;
    let (limit, offset) = page(&input);
    let inv = sql::table(ctx, "trade", "invoice")?;
    let pay = sql::table(ctx, "money", "payment")?;
    let un = sql::table(ctx, "ledger", "unit")?;
    let base = base_unit_code(ctx).await?;
    let today = sarbast_posting::clock::today(ctx).await?;
    let with = format!(
        "with doc as ( \
           select id, number, kind::text as kind, date, total_minor as amount, $2::text as unit, \
                  state::text as state, created_at, paid_minor as paid, due_date as due from {inv} \
           where party = $1 and archived_at is null and replaced_by is null and {sold} \
           union all \
           select p.id, p.number, p.kind::text, p.date, p.amount_minor, u.code::text, \
                  p.state::text, p.created_at, null, null from {pay} p join {un} u on u.id = p.unit \
           where p.party = $1 and p.archived_at is null and p.{taken}), \
         hit as (select * from doc where ($3::text is null or kind = $3) \
           and ($4::text is null or case when $4 in ('unpaid', 'partial', 'paid', 'overdue') \
             then state = 'posted' and kind in ('sale', 'purchase') and case $4 \
               when 'unpaid' then paid = 0 \
               when 'partial' then paid > 0 and paid < amount \
               when 'paid' then paid >= amount \
               else paid < amount and due < $7::date end \
             else state = $4 end) \
           and ($5::date is null or date >= $5::date) and ($6::date is null or date <= $6::date)) "
    );
    let mut tx = sql::read_tx(ctx).await?;
    let total: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "{with} select count(*) from hit"
    )))
    .bind(id)
    .bind(&base)
    .bind(&kind)
    .bind(&status)
    .bind(&from)
    .bind(&to)
    .bind(&today)
    .fetch_one(tx.conn())
    .await?;
    type Row = (Uuid, String, String, String, String, String, String);
    let rows: Vec<Row> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "{with} select id, coalesce(number, ''), kind, date::text, coalesce(amount, 0)::text, unit, state \
         from hit order by date desc, created_at desc, id limit {limit} offset {offset}"
    )))
    .bind(id)
    .bind(&base)
    .bind(&kind)
    .bind(&status)
    .bind(&from)
    .bind(&to)
    .bind(&today)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(json!({
        "total": total,
        "rows": rows.into_iter().map(|(id, number, kind, date, amount, unit, status)| json!({
            "id": id.to_string(), "number": number, "type": kind, "date": date,
            "amount": money(&unit, num(&amount)), "status": status,
        })).collect::<Vec<_>>(),
    }))
}

/// Name, code and phone of some parties.
async fn people(ctx: &Ctx, ids: &[Uuid]) -> Result<HashMap<Uuid, (String, String, String)>> {
    let pt = sql::table(ctx, "party", "party")?;
    let mut tx = sql::read_tx(ctx).await?;
    let rows: Vec<(Uuid, String, String, String)> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "select id, code, name, coalesce(phone, '') from {pt} where id = any($1)"
    )))
    .bind(ids.to_vec())
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(rows
        .into_iter()
        .map(|(id, c, n, p)| (id, (c, n, p)))
        .collect())
}

/// `sb_party.party.debts` `{as_of?}` -> who owes us and whom we owe on a date, per currency, with
/// the sum of each side.
pub async fn debts(ctx: &Ctx, input: Value) -> Result<Value> {
    let day = as_of(ctx, &input).await?;
    let base = base_unit_code(ctx).await?;
    let by_party = party::balances_by_unit(ctx, None, Some(&day)).await?;
    let ids: Vec<Uuid> = by_party.keys().copied().collect();
    let who = people(ctx, &ids).await?;
    let mut units: Vec<&String> = by_party.values().flat_map(HashMap::keys).collect();
    units.sort_by_key(|u| (**u != base, (*u).clone()));
    units.dedup();
    let out: Vec<Value> = units
        .into_iter()
        .map(|unit| {
            let mut rows: Vec<(i128, Uuid)> = by_party
                .iter()
                .filter_map(|(p, m)| m.get(unit).map(|n| (*n, *p)))
                .collect();
            rows.sort_by(|a, b| b.0.abs().cmp(&a.0.abs()).then(a.1.cmp(&b.1)));
            let side = |sign: i128| {
                let list: Vec<Value> = rows
                    .iter()
                    .filter(|(n, _)| n.signum() == sign)
                    .filter_map(|(n, p)| {
                        who.get(p).map(|(code, name, phone)| {
                            json!({ "party_id": p, "code": code, "name": name, "phone": phone,
                                    "amount": money(unit, n.abs()) })
                        })
                    })
                    .collect();
                let sum: i128 = rows
                    .iter()
                    .filter(|(n, _)| n.signum() == sign)
                    .map(|(n, _)| n.abs())
                    .sum();
                (list, money(unit, sum))
            };
            let (owes_us, owes_total) = side(1);
            let (we_owe, we_total) = side(-1);
            json!({ "unit": unit, "owes_us": owes_us, "owes_us_total": owes_total,
                    "we_owe": we_owe, "we_owe_total": we_total })
        })
        .collect();
    Ok(json!({ "as_of": day, "units": out }))
}

/// `sb_party.party.followups` `{as_of?, sort?, limit?, offset?, promised_only?}` -> the debts to
/// chase. A debt is overdue after its due date (30 days after its own date when it has none),
/// oldest debts paid first and instalments not yet due left out. Promises due come first, promises
/// still ahead last; money received after a promise was written down closes it. `promised_only`
/// reads just the people who gave a date that has come, for a cheap reminder.
pub async fn followups(ctx: &Ctx, input: Value) -> Result<Value> {
    let day = as_of(ctx, &input).await?;
    let by_days = match text(&input, "sort").as_deref().unwrap_or("amount") {
        "amount" => false,
        "days" => true,
        _ => return Err(field_err("sort", "validation", "unknown order")),
    };
    let (limit, offset) = page(&input);
    let inv = sql::table(ctx, "trade", "invoice")?;
    let lines = party_lines(
        ctx,
        &format!("left join {inv} i on i.id::text = split_part(e.source_id, ':', 1)"),
    )?;
    let part = sql::table(ctx, "money", "instalment")?;
    let plan = sql::table(ctx, "money", "instalment_plan")?;
    let call = sql::table(ctx, "party", "party_call")?;
    let pt = sql::table(ctx, "party", "party")?;
    let un = sql::table(ctx, "ledger", "unit")?;
    let base = base_unit_code(ctx).await?;
    let only = if input
        .get("promised_only")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        format!(
            "and l.party in (select party from {call} where archived_at is null \
             and promised_on <= $1::date)"
        )
    } else {
        String::new()
    };
    let q = format!(
        "with ln as (select l.party, u.code::text as unit, l.id, e.date, e.created_at, e.source_kind, \
             coalesce(l.value_date, i.due_date, e.date + {GRACE_DAYS}) as due, \
             l.debit_minor as d, l.credit_minor as c, l.base_debit_minor as bd {lines} \
             and e.state <> 'reversed' and e.reverses is null and e.date <= $1::date {only}), \
         tot as (select party, unit, sum(d) - sum(c) as bal, sum(c) as paid from ln \
             group by party, unit having sum(d) - sum(c) > 0), \
         debt as (select party, unit, due, date, d, bd, sum(d) over w as hi from ln where d > 0 \
             window w as (partition by party, unit order by date, created_at, id)), \
         open as (select x.party, x.unit, x.due, x.date, x.bd, x.d, \
             greatest(0, least(x.d, x.hi - t.paid)) as n from debt x \
             join tot t on t.party = x.party and t.unit = x.unit), \
         late as (select party, unit, sum(n) as overdue, sum(n * bd / d) as worth, min(due) as since, min(date) as born \
             from open where n > 0 and due < $1::date group by party, unit), \
         ahead as (select pl.party, coalesce(u.code::text, $2) as unit, \
             sum(i.principal_minor - least(i.paid_part_minor + coalesce(i.returned_minor, 0), \
             i.principal_minor)) as n \
             from {part} i join {plan} pl on pl.id = i.plan left join {un} u on u.id = pl.unit \
             where i.archived_at is null and pl.archived_at is null and i.state = 'open' \
               and pl.state = 'active' and i.due_date >= $1::date group by 1, 2), \
         promise as (select distinct on (party) party, promised_on, date, created_at from {call} \
             where archived_at is null and promised_on is not null \
             order by party, date desc, created_at desc), \
         hit as (select t.party, t.unit, t.bal, \
             least(coalesce(late.overdue, 0), greatest(t.bal - coalesce(ahead.n, 0), 0)) as overdue, \
             coalesce(late.worth, 0) as worth, $1::date - late.since as days, $1::date - late.born as age, pr.promised_on \
             from tot t \
             left join late on late.party = t.party and late.unit = t.unit \
             left join ahead on ahead.party = t.party and ahead.unit = t.unit \
             left join promise pr on pr.party = t.party and not exists (select 1 from ln r \
                 where r.party = pr.party and r.c > 0 and r.source_kind like 'money.%' \
                 and r.date >= pr.date and r.created_at > pr.created_at)), \
         pick as (select h.*, p.name, p.code, coalesce(p.phone, '') as phone, \
             case when h.promised_on <= $1::date then 0 when h.promised_on > $1::date then 2 \
                  else 1 end as rank \
             from hit h join {pt} p on p.id = h.party \
             where h.overdue > 0 or h.promised_on <= $1::date) ",
    );
    let order = if by_days {
        "rank, days desc nulls last, worth desc"
    } else {
        "rank, worth desc, days desc nulls last"
    };
    let mut tx = sql::read_tx(ctx).await?;
    let (total, promised): (i64, i64) = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "{q} select count(*), count(*) filter (where rank = 0) from pick"
    )))
    .bind(&day)
    .bind(&base)
    .fetch_one(tx.conn())
    .await?;
    let sums: Vec<(String, String)> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "{q} select unit, sum(overdue)::text from pick group by unit order by unit"
    )))
    .bind(&day)
    .bind(&base)
    .fetch_all(tx.conn())
    .await?;
    type Row = (
        Uuid,
        String,
        String,
        String,
        String,
        String,
        String,
        Option<i32>,
        Option<i32>,
        Option<String>,
    );
    let rows: Vec<Row> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "{q} select party, code, name, phone, unit, bal::text, overdue::text, days, age, \
         promised_on::text from pick order by {order}, name, unit limit {limit} offset {offset}"
    )))
    .bind(&day)
    .bind(&base)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;

    let ids: Vec<Uuid> = rows.iter().map(|r| r.0).collect();
    let habit = habits(ctx, &day, &ids).await?;
    let mut sums = sums;
    sums.sort_by_key(|s| (s.0 != base, s.0.clone()));
    let rows: Vec<Value> = rows
        .into_iter()
        .map(
            |(id, code, name, phone, unit, bal, overdue, days, age, promised_on)| {
                let usual = habit
                    .get(&id)
                    .filter(|h| h.payments >= HABIT_PAYMENTS)
                    .map(|h| h.days);
                // the usual days count from the debt itself, so compare with the age of the debt
                let later = matches!((usual, age), (Some(u), Some(d)) if i64::from(d) > u);
                json!({
                    "party_id": id, "code": code, "name": name, "phone": phone,
                    "balance": money(&unit, num(&bal)), "overdue": money(&unit, num(&overdue)),
                    "days_late": days, "usual_days": usual, "later_than_usual": later,
                    "promised_on": promised_on,
                })
            },
        )
        .collect();
    Ok(json!({
        "as_of": day,
        "rows": rows,
        "total": total,
        "promised_due": promised,
        "overdue": cells(&base, sums.into_iter().map(|(u, n)| (u, num(&n)))),
    }))
}
