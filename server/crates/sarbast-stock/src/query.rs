//! Paged reads for a shop with many goods: the list and card of items and the movement journal.
//! Everything filters, sorts and pages in SQL.

use std::collections::HashMap;

use rust_decimal::Decimal;
use sarbast_party::util::{base_unit_code, dec_str, field_err, money, text};
use sarbast_posting::{Code, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;
use uuid::Uuid;

use crate::item::{drop_cost, on_hand, to_ui};
use crate::moves::{id_input, value_of};
use crate::prices::{level_of, price_of};

/// Cost and value: the shop's one rule; other editions keep them for those who run the stock.
pub(crate) async fn sees_cost(ctx: &Ctx) -> Result<bool> {
    let p = &ctx.principal;
    let runs_stock = p.is_tenant_admin() || p.has_role("stock.manager");
    sarbast_posting::shop_roles::sees_cost(ctx, runs_stock).await
}

/// Arabic letters and eastern digits read like the Persian and Latin ones.
const FOLD_FROM: &str = "يىك۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩";
const FOLD_TO: &str = "ییک01234567890123456789";

fn fold(s: &str) -> String {
    let to: Vec<char> = FOLD_TO.chars().collect();
    s.to_lowercase()
        .chars()
        .map(|c| FOLD_FROM.chars().position(|f| f == c).map_or(c, |i| to[i]))
        .collect()
}

/// `like` patterns, one per word of the search.
pub(crate) fn words(input: &Value, k: &str) -> Vec<String> {
    let Some(q) = text(input, k) else {
        return Vec::new();
    };
    fold(&q)
        .split_whitespace()
        .map(|w| {
            let w = w
                .replace('\\', "\\\\")
                .replace('%', "\\%")
                .replace('_', "\\_");
            format!("%{w}%")
        })
        .collect()
}

/// SQL: the folded text an item is searched by, of the item table alias `i`.
pub(crate) fn haystack() -> String {
    format!(
        "translate(lower(concat_ws(' ', i.name, i.code, i.barcode, i.pack_barcode, i.category)), '{FOLD_FROM}', '{FOLD_TO}')"
    )
}

/// `(rows, rows to skip)`; pages count from 1, as the screens show them.
pub(crate) fn page_of(input: &Value, default: i64) -> (i64, i64) {
    let n = |k: &str| input.get(k).and_then(Value::as_i64);
    let size = n("page_size").unwrap_or(default).clamp(1, 200);
    (
        size,
        (n("page").unwrap_or(1).clamp(1, 1_000_000) - 1) * size,
    )
}

/// Stock on hand per item, as a subquery `(item, q)`; `$1` is an optional warehouse.
fn stock_sql(sm: &str) -> String {
    format!(
        "select item, sum(case when direction = 'in' then qty else -qty end) q from {sm} \
         where state = 'posted' and archived_at is null and ($1::uuid is null or warehouse = $1) group by item"
    )
}

const TRACKED: &str = "(i.track_stock and i.kind::text <> 'service')";
/// At or under its minimum; an item without a minimum is never low.
const LOW: &str = "(i.reorder_level > 0 and coalesce(s.q, 0) <= i.reorder_level)";

/// The items of the ids, in their order, as the UI `Item`, with `on_hand` and the thumbnail.
async fn rows_of(ctx: &Ctx, ids: &[(Uuid, Decimal)], party: Option<Uuid>) -> Result<Vec<Value>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let unit = base_unit_code(ctx).await?;
    let mut found = Vec::new();
    for part in ids.chunks(200) {
        let list: Vec<String> = part.iter().map(|(id, _)| id.to_string()).collect();
        let filter = Some(json!({ "id": { "in": list } }));
        found.extend(st::list(ctx, "stock", "item", filter, &[], 200).await?);
    }
    let by_id: HashMap<Uuid, _> = found
        .into_iter()
        .filter_map(|r| Some((st::id_of(&r).ok()?, r)))
        .collect();
    let level = match party {
        Some(p) => Some(level_of(ctx, p).await?),
        None => None,
    };
    let see = sees_cost(ctx).await?;
    Ok(ids
        .iter()
        .filter_map(|(id, q)| {
            let r = by_id.get(id)?;
            let mut v = to_ui(r, &unit, *q);
            v["picture"] = json!(st::str_of(r, "picture").unwrap_or(""));
            if let Some(level) = &level {
                v["party_price"] = price_of(&v, level);
            }
            if !see {
                drop_cost(&mut v);
            }
            Some(v)
        })
        .collect())
}

/// `sb_stock.item.query` -> `{rows, total, low, categories}`. With `rows_only` (a search box)
/// the low-stock count and the categories, which read the whole catalogue, are left empty.
pub async fn items(ctx: &Ctx, input: Value) -> Result<Value> {
    let it = sql::table(ctx, "stock", "item")?;
    let sm = sql::table(ctx, "stock", "stock_move")?;
    let (size, skip) = page_of(&input, 50);
    // the picked ones of a label run, all at once
    let picked: Option<Vec<Uuid>> = input.get("ids").and_then(Value::as_array).map(|a| {
        a.iter()
            .filter_map(|v| v.as_str().and_then(|s| Uuid::parse_str(s).ok()))
            .take(2000)
            .collect()
    });
    let size = picked
        .as_ref()
        .map_or(size, |p| i64::try_from(p.len()).unwrap_or(size));
    let stock = text(&input, "stock").unwrap_or_default();
    let by_stock = match stock.as_str() {
        "low" => format!("{TRACKED} and {LOW}"),
        "out" => format!("{TRACKED} and coalesce(s.q, 0) <= 0"),
        "in" => "coalesce(s.q, 0) > 0".to_string(),
        _ => "true".to_string(),
    };
    let visible = match text(&input, "visibility").as_deref() {
        Some("hidden") => "not i.active",
        Some("all") => "true",
        _ => "i.active",
    };
    let order = match text(&input, "sort").as_deref() {
        Some("code") => "i.code",
        Some("stock") => "coalesce(s.q, 0), i.name",
        Some("price") => "i.sale_price_minor desc, i.name",
        Some("newest") => "i.created_at desc",
        _ => "i.name",
    };
    let hay = haystack();
    // adding up every movement is only needed to filter or sort by stock; otherwise the rows of
    // the page are added up after they are found
    let by_level = by_stock != "true" || order.starts_with("coalesce(s.q");
    let (level, from) = if by_level {
        (
            "coalesce(s.q, 0)",
            format!(
                "{it} i left join ({}) s on s.item = i.id where true",
                stock_sql(&sm)
            ),
        )
    } else {
        ("0", format!("{it} i where $1::uuid is null"))
    };
    let q = format!(
        "select i.id, {level}::text, count(*) over() from {from} \
         and i.archived_at is null and {visible} and {by_stock} \
           and ($2::text is null or i.category = $2) \
           and not exists (select 1 from unnest($3::text[]) w where {hay} not like w) \
           and ($6::uuid[] is null or i.id = any($6)) \
         order by {order}, i.id limit $4 offset $5"
    );
    let low = format!(
        "select count(*) from {it} i left join ({}) s on s.item = i.id \
         where i.archived_at is null and i.active and {TRACKED} and {LOW}",
        stock_sql(&sm)
    );
    let categories = format!(
        "select distinct category from {it} where archived_at is null and coalesce(category, '') <> '' order by 1"
    );
    let mut tx = sql::read_tx(ctx).await?;
    // tenant rows look like one row to the planner: a nested loop would add up the whole
    // table again for every row of a large shop
    sqlx::query("set local enable_nestloop = off")
        .execute(tx.conn())
        .await?;
    let found: Vec<(Uuid, String, i64)> = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .bind(None::<Uuid>)
        .bind(text(&input, "category"))
        .bind(words(&input, "search"))
        .bind(size)
        .bind(skip)
        .bind(picked)
        .fetch_all(tx.conn())
        .await?;
    let rows_only = input.get("rows_only").and_then(Value::as_bool) == Some(true);
    let (mut low_count, mut names) = (0_i64, Vec::<(String,)>::new());
    if !rows_only {
        (low_count,) = sqlx::query_as(sqlx::AssertSqlSafe(low))
            .bind(None::<Uuid>)
            .fetch_one(tx.conn())
            .await?;
        names = sqlx::query_as(sqlx::AssertSqlSafe(categories))
            .fetch_all(tx.conn())
            .await?;
    }
    let mut on_hand_of: HashMap<Uuid, String> = HashMap::new();
    if !by_level {
        let page: Vec<Uuid> = found.iter().map(|r| r.0).collect();
        let sums: Vec<(Uuid, String)> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
            "select item, sum(case when direction = 'in' then qty else -qty end)::text from {sm} \
             where state = 'posted' and archived_at is null and item = any($1) group by item"
        )))
        .bind(page)
        .fetch_all(tx.conn())
        .await?;
        on_hand_of.extend(sums);
    }
    tx.commit().await?;
    let total = found.first().map_or(0, |r| r.2);
    let ids: Vec<(Uuid, Decimal)> = found
        .into_iter()
        .map(|(id, n, _)| {
            let n = on_hand_of.get(&id).unwrap_or(&n);
            (id, n.parse().unwrap_or(Decimal::ZERO))
        })
        .collect();
    let rows = rows_of(ctx, &ids, id_input(&input, "party_id")?).await?;
    Ok(json!({
        "rows": rows,
        "total": total,
        "low": low_count,
        "categories": names.into_iter().map(|c| c.0).collect::<Vec<_>>(),
    }))
}

/// `sb_stock.item.picture` -> `{picture}`.
pub async fn picture(ctx: &Ctx, input: Value) -> Result<Value> {
    let id =
        id_input(&input, "id")?.ok_or_else(|| field_err("id", "validation", "choose an item"))?;
    let r = st::get(ctx, "stock", "item", id).await?;
    Ok(json!({ "picture": st::str_of(&r, "picture").unwrap_or("") }))
}

/// `sb_stock.item.get` -> the item, its stock per warehouse, what was bought and sold and by whom,
/// and how its prices moved.
pub async fn item(ctx: &Ctx, input: Value) -> Result<Value> {
    let id =
        id_input(&input, "id")?.ok_or_else(|| field_err("id", "validation", "choose an item"))?;
    let unit = base_unit_code(ctx).await?;
    let record = st::get(ctx, "stock", "item", id).await?;
    let mut out = to_ui(&record, &unit, on_hand(ctx, id).await?);
    out["picture"] = json!(st::str_of(&record, "picture").unwrap_or(""));
    let see = sees_cost(ctx).await?;
    if !see {
        drop_cost(&mut out);
    }

    let sm = sql::table(ctx, "stock", "stock_move")?;
    let wh = sql::table(ctx, "stock", "warehouse")?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let line = sql::table(ctx, "trade", "invoice_line")?;
    let party = sql::table(ctx, "party", "party")?;
    let levels = format!(
        "select w.id, w.name, sum(case when m.direction = 'in' then m.qty else -m.qty end)::text \
         from {sm} m join {wh} w on w.id = m.warehouse \
         where m.state = 'posted' and m.archived_at is null and m.item = $1 group by w.id, w.name, w.code order by w.code"
    );
    let from = format!(
        "from {line} l join {inv} v on v.id = l.invoice left join {party} p on p.id = v.party \
         where l.item = $1 and l.archived_at is null and v.archived_at is null and v.state = 'posted'"
    );
    let trade = format!(
        "select v.id, v.kind::text kind, coalesce(v.number, '') number, v.date::text date, \
                coalesce(p.name, '') party, l.qty::text qty, l.unit_price_minor::text price \
         {from} order by v.date desc, v.created_at desc, l.seq limit 50"
    );
    // the last one of a kind may be older than the newest 50 lines
    let last = format!(
        "select distinct on (v.kind) v.id, v.kind::text kind, coalesce(v.number, '') number, v.date::text date, \
                coalesce(p.name, '') party, l.qty::text qty, l.unit_price_minor::text price \
         {from} and v.kind in ('sale', 'purchase') order by v.kind, v.date desc, v.created_at desc"
    );
    let buyers = format!(
        "select p.id, p.name, sum(l.qty)::text qty, max(v.date)::text date {from} and v.kind = 'sale' \
         and p.id is not null group by p.id, p.name order by max(v.date) desc, p.name limit 10"
    );
    let changes = sql::table(ctx, "stock", "price_change")?;
    let prices = format!(
        "select list::text, old_minor::text, new_minor::text, created_at::date::text from {changes} \
         where item = $1 and archived_at is null and not coalesce(undone, false) order by created_at desc, id desc limit 40"
    );
    let mut tx = sql::read_tx(ctx).await?;
    let stock: Vec<(Uuid, String, String)> = sqlx::query_as(sqlx::AssertSqlSafe(levels))
        .bind(id)
        .fetch_all(tx.conn())
        .await?;
    let lines = sqlx::query(sqlx::AssertSqlSafe(trade))
        .bind(id)
        .fetch_all(tx.conn())
        .await?;
    let lasts = sqlx::query(sqlx::AssertSqlSafe(last))
        .bind(id)
        .fetch_all(tx.conn())
        .await?;
    let buyers: Vec<(Uuid, String, String, String)> = sqlx::query_as(sqlx::AssertSqlSafe(buyers))
        .bind(id)
        .fetch_all(tx.conn())
        .await?;
    let prices: Vec<(String, Option<String>, Option<String>, String)> =
        sqlx::query_as(sqlx::AssertSqlSafe(prices))
            .bind(id)
            .fetch_all(tx.conn())
            .await?;
    tx.commit().await?;

    // what the shop paid is a cost, so it is hidden with it
    let of = |r: &sqlx::postgres::PgRow| -> Option<Value> {
        let kind: String = r.get("kind");
        let buying = kind.starts_with("purchase");
        if buying && !see {
            return None;
        }
        let price: Option<String> = r.get("price");
        Some(json!({
            "invoice_id": r.get::<Uuid, _>("id").to_string(),
            "kind": kind,
            "number": r.get::<String, _>("number"),
            "date": r.get::<String, _>("date"),
            "party_name": r.get::<String, _>("party"),
            "qty": plain(&r.get::<String, _>("qty")),
            "price": money(&unit, price.and_then(|p| p.parse().ok()).unwrap_or(0)),
        }))
    };
    let last = |k: &str| {
        lasts
            .iter()
            .find(|r| r.get::<String, _>("kind") == k)
            .and_then(of)
            .unwrap_or(Value::Null)
    };
    out["last_buy"] = last("purchase");
    out["last_sale"] = last("sale");
    out["invoices"] = lines.iter().filter_map(&of).collect();
    out["stock"] = stock
        .into_iter()
        .map(|(w, name, q)| json!({ "warehouse_id": w.to_string(), "warehouse_name": name, "on_hand": plain(&q) }))
        .collect();
    out["buyers"] = buyers
        .into_iter()
        .map(|(p, name, q, date)| json!({ "party_id": p.to_string(), "name": name, "qty": plain(&q), "date": date }))
        .collect();
    let num = |v: Option<String>| {
        v.and_then(|v| v.parse::<i128>().ok())
            .map(|v| money(&unit, v))
    };
    out["price_history"] = prices
        .into_iter()
        .map(|(list, old, new, date)| json!({ "list": list, "old": num(old), "new": num(new), "date": date }))
        .collect();
    Ok(out)
}

/// A numeric of the database without its trailing zeros.
pub(crate) fn plain(n: &str) -> String {
    dec_str(n.parse().unwrap_or(Decimal::ZERO))
}

/// Display names of the company's users; empty when the member list is unavailable.
async fn member_names(ctx: &Ctx) -> HashMap<Uuid, String> {
    let Ok(out) = ctx
        .kernel()
        .execute(ctx.internal(), "sotun.member.list", json!({}))
        .await
    else {
        return HashMap::new();
    };
    out["items"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| {
            let id: Uuid = m["user_id"].as_str()?.parse().ok()?;
            let name = m["display_name"].as_str().filter(|s| !s.trim().is_empty());
            let email = m["email"].as_str().filter(|s| !s.trim().is_empty());
            Some((id, name.or(email)?.to_string()))
        })
        .collect()
}

/// `sb_stock.stock.journal` -> `{rows, total}`, newest first. With `item_id` each row carries the
/// stock after it.
pub async fn journal(ctx: &Ctx, input: Value) -> Result<Value> {
    moves_page(ctx, input, None).await
}

/// `sb_stock.stock.move_get` `{id}` -> one row of the journal.
pub async fn move_get(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = id_input(&input, "id")?
        .ok_or_else(|| field_err("id", "validation", "choose a movement"))?;
    let mut page = moves_page(ctx, json!({}), Some(id)).await?;
    match page["rows"].get_mut(0) {
        Some(row) => Ok(row.take()),
        None => Err(Code::NotFound.with("there is no such movement", &[("id", id.to_string())])),
    }
}

/// One page of movements, or the single movement `only`.
async fn moves_page(ctx: &Ctx, input: Value, only: Option<Uuid>) -> Result<Value> {
    let sm = sql::table(ctx, "stock", "stock_move")?;
    let it = sql::table(ctx, "stock", "item")?;
    let wh = sql::table(ctx, "stock", "warehouse")?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let count = sql::table(ctx, "stock", "stock_count")?;
    let (size, skip) = page_of(&input, 50);
    let date = |k: &str| -> Result<Option<String>> {
        text(&input, k)
            .map(|d| sarbast_posting::posting::check_date(&d))
            .transpose()
            .map_err(|_| field_err(k, "validation", "the date must be YYYY-MM-DD"))
    };
    let (item, place) = (
        id_input(&input, "item_id")?,
        id_input(&input, "warehouse_id")?,
    );
    let balance = if item.is_some() {
        "(sum(case when direction = 'in' then qty else -qty end) over (order by date, created_at, id))::text"
    } else {
        "null::text"
    };
    let kind = "case when m.kind = 'adjust' and c.counts -> m.item::text ->> 'change' = 'true' \
                then m.direction::text else m.kind end";
    let q = format!(
        "with m as ( \
           select id, date, item, warehouse, qty, direction, unit_cost_minor, doc_no, source_id, created_by, created_at, \
                  {balance} as balance, \
                  case when source_kind = 'stock.count' then 'adjust' \
                       when source_kind like 'stock.transfer%' then 'transfer' \
                       else direction::text end as kind, \
                  source_kind \
           from {sm} where state = 'posted' and archived_at is null \
             and ($1::uuid is null or item = $1) and ($2::uuid is null or warehouse = $2)) \
         select m.id, m.date::text date, m.item, i.name item_name, i.code item_code, m.warehouse, w.name warehouse_name, \
                m.qty::text qty, m.direction::text direction, {kind} as kind, m.unit_cost_minor::text cost, \
                coalesce(m.doc_no, '') doc_no, coalesce(m.source_kind, '') source_kind, m.created_by, m.balance, \
                v.id invoice_id, v.kind::text invoice_kind, v.number invoice_number, coalesce(c.reason, '') note, \
                coalesce(c.counts -> m.item::text ->> 'qty', c.counts ->> m.item::text) counted, count(*) over() total \
         from m join {it} i on i.id = m.item join {wh} w on w.id = m.warehouse \
         left join {inv} v on m.source_kind like 'trade.invoice%' and v.id::text = split_part(m.source_id, ':', 1) \
         left join {count} c on m.source_kind = 'stock.count' and c.id::text = split_part(m.source_id, ':', 1) \
         where ($3::date is null or m.date >= $3::date) and ($4::date is null or m.date <= $4::date) \
           and ($5::text is null or {kind} = $5) and ($8::uuid is null or m.id = $8) \
         order by m.date desc, m.created_at desc, m.id desc limit $6 offset $7"
    );
    let mut tx = sql::read_tx(ctx).await?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(q))
        .bind(item)
        .bind(place)
        .bind(date("from")?)
        .bind(date("to")?)
        .bind(text(&input, "kind"))
        .bind(size)
        .bind(skip)
        .bind(only)
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    let names = member_names(ctx).await;
    let unit = base_unit_code(ctx).await?;
    let see = sees_cost(ctx).await?;
    let total = rows.first().map_or(0, |r| r.get::<i64, _>("total"));
    let out: Vec<Value> = rows
        .iter()
        .map(|r| {
            let kind: String = r.get("kind");
            let qty: Decimal = r.get::<String, _>("qty").parse().unwrap_or(Decimal::ZERO);
            let cost: i128 = r.get::<Option<String>, _>("cost").and_then(|c| c.parse().ok()).unwrap_or(0);
            // adjustments and transfers carry their sign; in and out say it by their kind
            let signed = matches!(kind.as_str(), "adjust" | "transfer") && r.get::<String, _>("direction") == "out";
            let user = r
                .get::<Option<Uuid>, _>("created_by")
                .and_then(|u| names.get(&u).cloned())
                .unwrap_or_default();
            let counted = r.get::<Option<String>, _>("counted").filter(|_| kind == "adjust");
            json!({
                "id": r.get::<Uuid, _>("id").to_string(),
                "date": r.get::<String, _>("date"),
                "item_id": r.get::<Uuid, _>("item").to_string(),
                "item_name": r.get::<String, _>("item_name"),
                "item_code": r.get::<Option<String>, _>("item_code").unwrap_or_default(),
                "warehouse_id": r.get::<Uuid, _>("warehouse").to_string(),
                "warehouse_name": r.get::<String, _>("warehouse_name"),
                "doc_no": r.get::<String, _>("doc_no"),
                "source": r.get::<String, _>("source_kind"),
                "invoice_id": r.get::<Option<Uuid>, _>("invoice_id").map(|i| i.to_string()).unwrap_or_default(),
                "invoice_kind": r.get::<Option<String>, _>("invoice_kind").unwrap_or_default(),
                "invoice_number": r.get::<Option<String>, _>("invoice_number").unwrap_or_default(),
                "kind": kind,
                "counted": counted,
                "note": r.get::<String, _>("note"),
                "qty": dec_str(if signed { -qty } else { qty }),
                "unit_cost": see.then(|| money(&unit, cost)),
                "value": see.then(|| money(&unit, value_of(qty, cost))),
                "user": user,
                "balance": r.get::<Option<String>, _>("balance").map(|b| plain(&b)),
            })
        })
        .collect();
    Ok(json!({ "rows": out, "total": total }))
}

/// `sb_stock.warehouse.goods` -> `{rows, total, value}`: what one warehouse holds.
pub async fn warehouse_goods(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = id_input(&input, "id")?
        .ok_or_else(|| field_err("id", "validation", "choose a warehouse"))?;
    let it = sql::table(ctx, "stock", "item")?;
    let sm = sql::table(ctx, "stock", "stock_move")?;
    let (size, skip) = page_of(&input, 50);
    let hay = haystack();
    let from = format!(
        "from {it} i join ({}) s on s.item = i.id where i.archived_at is null and s.q <> 0",
        stock_sql(&sm)
    );
    let q = format!(
        "select i.id, s.q::text, count(*) over() {from} \
         and not exists (select 1 from unnest($2::text[]) w where {hay} not like w) \
         order by i.name, i.id limit $3 offset $4"
    );
    let value = format!("select coalesce(sum(round(s.q * i.cost_minor)), 0)::text {from}");
    let mut tx = sql::read_tx(ctx).await?;
    let found: Vec<(Uuid, String, i64)> = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .bind(id)
        .bind(words(&input, "search"))
        .bind(size)
        .bind(skip)
        .fetch_all(tx.conn())
        .await?;
    let (value,): (String,) = sqlx::query_as(sqlx::AssertSqlSafe(value))
        .bind(id)
        .fetch_one(tx.conn())
        .await?;
    tx.commit().await?;
    let total = found.first().map_or(0, |r| r.2);
    let ids: Vec<(Uuid, Decimal)> = found
        .into_iter()
        .map(|(id, n, _)| (id, n.parse().unwrap_or(Decimal::ZERO)))
        .collect();
    let value: Decimal = value.parse().unwrap_or(Decimal::ZERO);
    let unit = base_unit_code(ctx).await?;
    let value = sees_cost(ctx)
        .await?
        .then(|| money(&unit, value.trunc().to_string().parse().unwrap_or(0)));
    Ok(json!({ "rows": rows_of(ctx, &ids, None).await?, "total": total, "value": value }))
}
