//! What to order, what does not sell, and how the stock of a period moved. All sums are done by
//! the database in exact numbers.

use sarbast_party::util::{base_unit_code, money};
use sarbast_posting::sql;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;
use uuid::Uuid;

use crate::prices::order_days;
use crate::query::{plain, sees_cost};

/// Days of sales the daily rate is taken from, and the fewest sale days that make a rate.
const WINDOW: i64 = 56;
const SALE_DAYS: i64 = 5;

/// `sb_stock.reorder.suggest` -> what is at or below its minimum or will run out before a delivery
/// arrives, with the numbers behind each suggestion and the supplier last bought from.
///
/// With enough history (8 weeks, 5 days with a sale) the reorder point is `d*L + 1.65*s*sqrt(L)`
/// and the order brings the stock up to `d*(L+R) + 1.65*s*sqrt(L+R)`: `d` is what sells a day, `s`
/// how much that varies, `L` the days a delivery takes, `R` the days an order should last.
/// Otherwise only the minimum of the item counts, and the order brings it to twice the minimum.
pub async fn suggest(ctx: &Ctx, _input: Value) -> Result<Value> {
    let (lead, cover) = order_days(ctx).await?;
    let today = sarbast_posting::clock::today(ctx).await?;
    let it = sql::table(ctx, "stock", "item")?;
    let sm = sql::table(ctx, "stock", "stock_move")?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let line = sql::table(ctx, "trade", "invoice_line")?;
    let party = sql::table(ctx, "party", "party")?;
    let q = format!(
        "with have as ( \
            select item, sum(case when direction = 'in' then qty else -qty end) q, min(date) first from {sm} \
            where state = 'posted' and archived_at is null group by item), \
         daily as ( \
            select l.item, v.date, sum(case when v.kind = 'sale' then l.qty else -l.qty end) q \
            from {line} l join {inv} v on v.id = l.invoice \
            where v.state = 'posted' and v.archived_at is null and l.archived_at is null \
              and v.kind in ('sale', 'sale_return') and v.date > $1::date - {WINDOW} and v.date <= $1::date \
            group by l.item, v.date), \
         sold as ( \
            select item, greatest(sum(q), 0) total, sum(q * q) squares, count(*) filter (where q > 0) days \
            from daily group by item), \
         base as ( \
            select i.id, i.code, i.name, i.uom, i.unit_label, coalesce(i.reorder_level, 0) minimum, \
                   coalesce(i.pack_size, 0) pack, coalesce(h.q, 0) on_hand, coalesce(s.total, 0) sold, \
                   coalesce(s.total, 0) / {WINDOW} d, \
                   sqrt(greatest(coalesce(s.squares, 0) / {WINDOW} - power(coalesce(s.total, 0) / {WINDOW}, 2), 0)) dev, \
                   (coalesce(s.days, 0) >= {SALE_DAYS} and h.first <= $1::date - {WINDOW}) rated \
            from {it} i left join have h on h.item = i.id left join sold s on s.item = i.id \
            where i.archived_at is null and i.active and i.track_stock and i.kind::text <> 'service'), \
         calc as ( \
            select *, \
                   greatest(minimum, case when rated then d * $2 + 1.65 * dev * sqrt($2::numeric) else 0 end) point, \
                   greatest(minimum * 2, case when rated then d * ($2 + $3) + 1.65 * dev * sqrt(($2 + $3)::numeric) else 0 end) target \
            from base), \
         need as ( \
            select *, case when coalesce(uom, 'pcs') in ('pcs', 'piece', 'box') then ceil(target - on_hand) \
                           else round(target - on_hand, 1) end as raw \
            from calc where point > 0 and on_hand <= point), \
         bought as ( \
            select distinct on (l.item) l.item, v.party, p.name supplier, l.unit_price_minor::text price \
            from {line} l join {inv} v on v.id = l.invoice join {party} p on p.id = v.party \
            where l.item in (select id from need) and v.kind = 'purchase' and v.state = 'posted' \
              and v.archived_at is null \
            order by l.item, v.date desc, v.created_at desc) \
         select n.id, n.code, n.name, n.uom, coalesce(n.unit_label, '') unit_label, n.on_hand::text, n.minimum::text, \
                n.sold::text, round(n.d, 2)::text daily, coalesce(n.rated, false) rated, \
                (case when n.pack > 1 then ceil(n.raw / n.pack) * n.pack else n.raw end)::text suggested, \
                b.party supplier_id, b.supplier, b.price \
         from need n left join bought b on b.item = n.id \
         where n.raw > 0 \
         order by b.supplier nulls last, n.name, n.id limit 500"
    );
    let mut tx = sql::read_tx(ctx).await?;
    // tenant rows look like one row to the planner: a nested loop would add up the whole
    // table again for every row of a large shop
    sqlx::query("set local enable_nestloop = off")
        .execute(tx.conn())
        .await?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(q))
        .bind(&today)
        .bind(lead)
        .bind(cover)
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    let unit = base_unit_code(ctx).await?;
    let see = sees_cost(ctx).await?;
    let out: Vec<Value> = rows
        .iter()
        .map(|r| {
            let price: Option<i128> = r.get::<Option<String>, _>("price").and_then(|p| p.parse().ok());
            json!({
                "item_id": r.get::<Uuid, _>("id").to_string(),
                "code": r.get::<String, _>("code"),
                "name": r.get::<String, _>("name"),
                "unit": crate::item::ui_unit(r.get::<Option<String>, _>("uom").as_deref()),
                "unit_label": r.get::<String, _>("unit_label"),
                "on_hand": plain(&r.get::<String, _>("on_hand")),
                "minimum": plain(&r.get::<String, _>("minimum")),
                "sold": plain(&r.get::<String, _>("sold")),
                "daily": plain(&r.get::<String, _>("daily")),
                "by_sales": r.get::<bool, _>("rated"),
                "suggested": plain(&r.get::<String, _>("suggested")),
                "supplier_id": r.get::<Option<Uuid>, _>("supplier_id").map(|i| i.to_string()).unwrap_or_default(),
                "supplier_name": r.get::<Option<String>, _>("supplier").unwrap_or_default(),
                "last_price": price.filter(|_| see).map(|p| money(&unit, p)),
            })
        })
        .collect();
    Ok(json!({ "rows": out, "delivery_days": lead, "cover_days": cover, "window_days": WINDOW }))
}

/// `sb_stock.reorder.idle` `{days?}` -> `{rows, total, days}`: goods on the shelf that were not sold
/// for `days` (90), the most money first. Goods that came in within those days are not counted.
pub async fn idle(ctx: &Ctx, input: Value) -> Result<Value> {
    let days = input
        .get("days")
        .and_then(Value::as_i64)
        .unwrap_or(90)
        .clamp(1, 3650);
    let today = sarbast_posting::clock::today(ctx).await?;
    let it = sql::table(ctx, "stock", "item")?;
    let sm = sql::table(ctx, "stock", "stock_move")?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let line = sql::table(ctx, "trade", "invoice_line")?;
    let q = format!(
        "with have as ( \
            select item, sum(case when direction = 'in' then qty else -qty end) q, min(date) first from {sm} \
            where state = 'posted' and archived_at is null group by item), \
         last as ( \
            select l.item, max(v.date) date from {line} l join {inv} v on v.id = l.invoice \
            where v.kind = 'sale' and v.state = 'posted' and v.archived_at is null and l.archived_at is null \
            group by l.item) \
         select i.id, i.code, i.name, h.q::text on_hand, round(h.q * i.cost_minor)::text value, s.date::text last_sale, \
                sum(round(h.q * i.cost_minor)) over()::text total, count(*) over() count \
         from {it} i join have h on h.item = i.id left join last s on s.item = i.id \
         where i.archived_at is null and h.q > 0 and h.first <= $1::date - $2::int \
           and (s.date is null or s.date <= $1::date - $2::int) \
         order by h.q * i.cost_minor desc, i.name limit 300"
    );
    let mut tx = sql::read_tx(ctx).await?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(q))
        .bind(&today)
        .bind(days)
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    let unit = base_unit_code(ctx).await?;
    let see = sees_cost(ctx).await?;
    let cash = |s: Option<String>| {
        see.then(|| {
            money(
                &unit,
                s.and_then(|v| v.split('.').next().and_then(|v| v.parse().ok()))
                    .unwrap_or(0),
            )
        })
    };
    let out: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({
                "item_id": r.get::<Uuid, _>("id").to_string(),
                "code": r.get::<String, _>("code"),
                "name": r.get::<String, _>("name"),
                "on_hand": plain(&r.get::<String, _>("on_hand")),
                "value": cash(r.get("value")),
                "last_sale": r.get::<Option<String>, _>("last_sale"),
            })
        })
        .collect();
    let total = cash(rows.first().and_then(|r| r.get("total")));
    let count = rows.first().map_or(0, |r| r.get::<i64, _>("count"));
    Ok(json!({ "rows": out, "total": total, "count": count, "days": days }))
}

/// `sb_stock.report.stock_movement`: what each item had at the start of the period, what came in,
/// what went out and what is left. Moves between warehouses change none of it.
pub async fn movement(ctx: &Ctx, input: Value) -> Result<Value> {
    let date = |k: &str| {
        sarbast_posting::posting::check_date(input.get(k).and_then(Value::as_str).unwrap_or(""))
    };
    let (from, to) = (date("from")?, date("to")?);
    let it = sql::table(ctx, "stock", "item")?;
    let sm = sql::table(ctx, "stock", "stock_move")?;
    let signed = "case when m.direction = 'in' then m.qty else -m.qty end";
    let moved = "coalesce(m.source_kind, '') not like 'stock.transfer%' and m.date >= $1::date";
    let q = format!(
        "select i.code, i.name, \
                coalesce(sum({signed}) filter (where m.date < $1::date), 0)::text opening, \
                coalesce(sum(m.qty) filter (where {moved} and m.direction = 'in'), 0)::text qin, \
                coalesce(sum(m.qty) filter (where {moved} and m.direction = 'out'), 0)::text qout, \
                coalesce(sum({signed}), 0)::text closing \
         from {sm} m join {it} i on i.id = m.item \
         where m.state = 'posted' and m.archived_at is null and m.date <= $2::date and i.archived_at is null \
         group by i.id, i.code, i.name order by i.code"
    );
    let mut tx = sql::read_tx(ctx).await?;
    let rows: Vec<(String, String, String, String, String, String)> =
        sqlx::query_as(sqlx::AssertSqlSafe(q))
            .bind(&from)
            .bind(&to)
            .fetch_all(tx.conn())
            .await?;
    tx.commit().await?;
    let col =
        |key: &str, label: &str, kind: &str| json!({ "key": key, "label": label, "kind": kind });
    let out: Vec<Value> = rows
        .into_iter()
        .map(|(code, name, opening, qin, qout, closing)| {
            json!({ "code": code, "name": name, "opening": plain(&opening), "in": plain(&qin),
                    "out": plain(&qout), "closing": plain(&closing) })
        })
        .collect();
    Ok(json!({
        "id": input.get("id").and_then(Value::as_str).unwrap_or("stock_movement"),
        "from": from,
        "to": to,
        "columns": [
            col("code", "code", "text"),
            col("name", "item", "text"),
            col("opening", "opening", "qty"),
            col("in", "qty_in", "qty"),
            col("out", "qty_out", "qty"),
            col("closing", "on_hand", "qty"),
        ],
        "rows": out,
        "totals": null,
        "chart": null,
    }))
}
