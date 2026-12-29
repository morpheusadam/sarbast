//! A shop's expenses: what a cost carries beyond its entry (receipt number, item, "every month"),
//! correcting one, and the searchable list with totals by category (`sb_money.expense.page`).

use std::collections::HashMap;

use sarbast_posting::{Code, reverse, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;
use uuid::Uuid;

use crate::common::*;
use crate::shop_list::{date_of, folded, pattern, whole, window};

/// Reverse the cost that a new one corrects.
pub(crate) async fn replace(ctx: &Ctx, old: Uuid) -> Result<()> {
    sarbast_posting::limits::check_reversal(ctx).await?;
    let e = st::get(ctx, "ledger", "journal_entry", old).await?;
    let ours = matches!(
        st::str_of(&e, "source_kind"),
        Some("money.expense" | "money.income")
    );
    if !ours || st::str_of(&e, "state") != Some("posted") {
        return Err(Code::BadTransition.with(
            "only a posted expense can be corrected",
            &[("from", "other".into()), ("to", "reversed".into())],
        ));
    }
    let day = sarbast_posting::reversal_day(ctx, st::str_of(&e, "date").unwrap_or("")).await?;
    reverse(ctx, old, &day, Some("corrected")).await?;
    Ok(())
}

/// The photo and other files of a corrected cost go with the one that replaces it.
pub(crate) async fn move_files(ctx: &Ctx, old: Uuid, new: Uuid) -> Result<()> {
    let links = json!({ "owner_kind": "journal", "owner_id": old.to_string() });
    for l in st::list_all(ctx, "setup", "attachment_link", Some(links), &[]).await? {
        st::update(
            ctx,
            "setup",
            "attachment_link",
            st::id_of(&l)?,
            st::version_of(&l),
            &st::rec(json!({ "owner_id": new.to_string() })),
            &[],
        )
        .await?;
    }
    Ok(())
}

/// Keep the receipt number, item, way of paying and monthly mark of a new cost.
pub(crate) async fn keep_details(ctx: &Ctx, entry: Uuid, input: &Value) -> Result<()> {
    let receipt_no = in_str(input, "receipt_no").map(str::trim).unwrap_or("");
    let item = in_uuid(input, "item_id");
    let repeat = input["repeat"].as_bool().unwrap_or(false);
    let method = in_str(input, "method").unwrap_or("");
    if receipt_no.is_empty() && item.is_none() && !repeat && method.is_empty() {
        return Ok(());
    }
    let mut v = json!({ "entry": entry.to_string(), "receipt_no": receipt_no, "repeat": repeat });
    if let Some(i) = item {
        v["item"] = json!(i.to_string());
    }
    if !method.is_empty() {
        v["method"] = json!(method);
    }
    st::create(ctx, APP, "expense_info", &st::rec(v), &[]).await?;
    Ok(())
}

struct Found {
    id: Uuid,
    number: String,
    date: String,
    income: bool,
    reason: String,
    category: Uuid,
    note: String,
    unit: Uuid,
    amount: i128,
    base: i128,
    ledger: Uuid,
    party: Option<Uuid>,
    receipt_no: String,
    item: Option<Uuid>,
    repeat: bool,
    method: String,
    rate: String,
}

const COLUMNS: &str = "id, n, d::text as day, income, reason, cat, note, unit, amt::text as amt, \
                       base::text as base, ledger, party, receipt_no, item, repeat, \
                       method, rate";

fn found(r: &sqlx::postgres::PgRow) -> Found {
    Found {
        id: r.get("id"),
        number: r.get("n"),
        date: r.get("day"),
        income: r.get("income"),
        reason: r.get("reason"),
        category: r.get("cat"),
        note: r.get("note"),
        unit: r.get("unit"),
        amount: whole(&r.get::<String, _>("amt")),
        base: whole(&r.get::<String, _>("base")),
        ledger: r.get("ledger"),
        party: r.get("party"),
        receipt_no: r.get("receipt_no"),
        item: r.get("item"),
        repeat: r.get("repeat"),
        method: r.get("method"),
        rate: r.get("rate"),
    }
}

/// The rows as the screen shows them.
async fn shown(ctx: &Ctx, rows: &[Found], base: &str) -> Result<Vec<Value>> {
    let mut accounts = HashMap::new();
    for a in st::list_all(ctx, "ledger", "account", None, &[]).await? {
        accounts.insert(
            st::id_of(&a)?,
            st::str_of(&a, "name").unwrap_or("").to_string(),
        );
    }
    // one ledger account can back a drawer in each currency
    let base_id = base_unit(ctx).await?;
    let mut boxes = HashMap::new();
    for a in st::list_all(ctx, APP, "cash_account", None, &[]).await? {
        if let Some(l) = st::uuid_of(&a, "account") {
            boxes.insert(
                (l, st::uuid_of(&a, "unit").or(base_id)),
                (
                    st::id_of(&a)?,
                    st::str_of(&a, "name").unwrap_or("").to_string(),
                    st::str_of(&a, "kind") == Some("bank"),
                ),
            );
        }
    }
    let mut parties: Vec<Uuid> = rows.iter().filter_map(|r| r.party).collect();
    parties.sort();
    parties.dedup();
    let parties = party_names(ctx, &parties).await?;
    let wanted: Vec<String> = rows
        .iter()
        .filter_map(|r| r.item.map(|i| i.to_string()))
        .collect();
    let mut items = HashMap::new();
    for i in st::list_in(ctx, "stock", "item", "id", wanted).await? {
        items.insert(
            st::id_of(&i)?,
            st::str_of(&i, "name").unwrap_or("").to_string(),
        );
    }
    let mut units = Units::default();
    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let unit = units.code(ctx, r.unit).await?;
        let paid_from = boxes.get(&(r.ledger, Some(r.unit)));
        out.push(json!({
            "id": r.id,
            "number": r.number,
            "date": r.date,
            "kind": if r.income { "income" } else { "expense" },
            "reason": r.reason,
            "note": r.note,
            "category_id": r.category,
            "account_name": accounts.get(&r.category).cloned().unwrap_or_default(),
            "cash_id": paid_from.map(|b| b.0),
            "cash_name": paid_from.map(|b| b.1.clone()).unwrap_or_default(),
            "party_id": r.party,
            "party_name": r.party.and_then(|p| parties.get(&p)).cloned().unwrap_or_default(),
            "amount": money(&unit, r.amount),
            "base": money(base, r.base),
            "status": "posted",
            "receipt_no": r.receipt_no,
            "item_id": r.item,
            "item_name": r.item.and_then(|i| items.get(&i)).cloned().unwrap_or_default(),
            "repeat": r.repeat,
            // nothing recorded: what the box or bank paid from says
            "method": match (r.method.as_str(), paid_from) {
                ("", Some((_, _, bank))) => if *bank { "transfer" } else { "cash" },
                (m, _) => m,
            },
            "rate": Some(&r.rate).filter(|x| !x.is_empty()),
        }));
    }
    Ok(out)
}

/// `{kind?, from?, to?, category_id?, search?, month_from?, limit?, offset?}` ->
/// `{rows, count, total, categories, repeats}`. Corrected and deleted costs are left out.
/// `repeats` are the monthly costs whose last entry is older than `month_from`.
pub async fn page(ctx: &Ctx, input: &Value) -> Result<Value> {
    let text = |k: &str| in_str(input, k).unwrap_or("").to_string();
    let binds = [
        text("kind"),
        date_of(input, "from")?,
        date_of(input, "to")?,
        text("category_id"),
        in_str(input, "search").map(pattern).unwrap_or_default(),
    ];
    let month = date_of(input, "month_from")?;
    let entries = sql::table(ctx, "ledger", "journal_entry")?;
    let lines = sql::table(ctx, "ledger", "journal_line")?;
    let accounts = sql::table(ctx, "ledger", "account")?;
    let info = sql::table(ctx, APP, "expense_info")?;
    // an expense debits its category first; income credits it second
    let x = format!(
        "with x as ( \
           select e.id, coalesce(e.number, '') as n, e.\"date\" as d, e.created_at as c, \
                  e.source_kind = 'money.income' as income, coalesce(e.memo, '') as reason, \
                  o.account as cat, coalesce(o.memo, '') as note, o.unit as unit, \
                  o.debit_minor + o.credit_minor as amt, \
                  o.base_debit_minor + o.base_credit_minor as base, \
                  k.account as ledger, k.party as party, \
                  coalesce(i.receipt_no, '') as receipt_no, i.item as item, \
                  coalesce(i.repeat, false) as repeat, coalesce(e.rate, '') as rate, \
                  coalesce(i.method::text, '') as method \
           from {entries} e \
           join lateral (select * from {lines} l where l.entry = e.id order by l.seq limit 1 \
                         offset (e.source_kind = 'money.income')::int) o on true \
           join lateral (select * from {lines} l where l.entry = e.id order by l.seq limit 1 \
                         offset (e.source_kind <> 'money.income')::int) k on true \
           left join {info} i on i.entry = e.id and i.archived_at is null \
           where e.source_kind in ('money.expense', 'money.income') and e.state = 'posted' \
             and e.reverses is null \
         )"
    );
    let period = format!(
        "{x}, p as (select x.*, a.name as category from x left join {accounts} a on a.id = x.cat \
           where ($1 = '' or income = ($1 = 'income')) \
             and ($2 = '' or d >= nullif($2, '')::date) and ($3 = '' or d <= nullif($3, '')::date)), \
         f as (select * from p where ($4 = '' or cat::text = $4) \
           and ($5 = '' or {words} like $5))",
        words = folded("concat_ws(' ', n, reason, note, receipt_no, category)"),
    );
    let (limit, offset) = window(input);
    let sums =
        format!("{period} select count(*) as n, coalesce(sum(base), 0)::text as total from f");
    let rows = format!(
        "{period} select {COLUMNS} from f order by d desc, c desc limit {limit} offset {offset}"
    );
    let groups = format!(
        "{period} select cat, coalesce(category, '') as name, count(*) as n, \
           coalesce(sum(base), 0)::text as total from p \
         where $4 = $4 and $5 = $5 group by cat, category order by sum(base) desc"
    );
    let mut tx = sql::read_tx(ctx).await?;
    macro_rules! bound {
        ($text:expr) => {{
            let mut q = sqlx::query(sqlx::AssertSqlSafe($text));
            for b in &binds {
                q = q.bind(b);
            }
            q
        }};
    }
    let sums = bound!(sums).fetch_one(tx.conn()).await?;
    let rows: Vec<Found> = bound!(rows)
        .fetch_all(tx.conn())
        .await?
        .iter()
        .map(found)
        .collect();
    let groups: Vec<(Uuid, String, i64, i128)> = bound!(groups)
        .fetch_all(tx.conn())
        .await?
        .iter()
        .map(|r| {
            let total = whole(&r.get::<String, _>("total"));
            (r.get("cat"), r.get("name"), r.get("n"), total)
        })
        .collect();
    let due: Vec<Found> = if month.is_empty() {
        Vec::new()
    } else {
        // the last entry of each monthly cost, when none has been made since the month began
        let q = format!(
            "{x} select {COLUMNS} from ( \
               select distinct on (cat, reason) * from x where not income \
               order by cat, reason, d desc, c desc) last \
             where repeat and d < $1::date order by d limit 12"
        );
        sqlx::query(sqlx::AssertSqlSafe(q))
            .bind(&month)
            .fetch_all(tx.conn())
            .await?
            .iter()
            .map(found)
            .collect()
    };
    tx.commit().await?;

    let base = match base_unit(ctx).await? {
        Some(u) => Units::default().code(ctx, u).await?,
        None => String::new(),
    };
    Ok(json!({
        "rows": shown(ctx, &rows, &base).await?,
        "count": sums.get::<i64, _>("n"),
        "total": money(&base, whole(&sums.get::<String, _>("total"))),
        "categories": groups
            .into_iter()
            .map(|(id, name, n, total)| json!({ "id": id, "name": name, "count": n, "total": money(&base, total) }))
            .collect::<Vec<_>>(),
        "repeats": shown(ctx, &due, &base).await?,
    }))
}
