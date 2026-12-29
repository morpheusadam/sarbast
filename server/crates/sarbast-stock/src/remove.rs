//! Deleting what was made by mistake. Anything that was ever used stays and can only be hidden.

use sarbast_party::util::field_err;
use sarbast_posting::{sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::moves::{id_input, main_warehouse};

/// Whether the query finds anything about `id`.
async fn used(ctx: &Ctx, q: String, id: uuid::Uuid) -> Result<bool> {
    let mut tx = sql::read_tx(ctx).await?;
    let (yes,): (bool,) = sqlx::query_as(sqlx::AssertSqlSafe(format!("select exists ({q})")))
        .bind(id)
        .fetch_one(tx.conn())
        .await?;
    tx.commit().await?;
    Ok(yes)
}

/// `sb_stock.item.delete`.
pub async fn item(ctx: &Ctx, input: Value) -> Result<Value> {
    let id =
        id_input(&input, "id")?.ok_or_else(|| field_err("id", "validation", "choose an item"))?;
    let record = st::get(ctx, "stock", "item", id).await?;
    let sm = sql::table(ctx, "stock", "stock_move")?;
    let line = sql::table(ctx, "trade", "invoice_line")?;
    let count = sql::table(ctx, "stock", "stock_count")?;
    let q = format!(
        "select 1 from {sm} where item = $1 union all select 1 from {line} where item = $1 \
         union all select 1 from {count} where status = 'posted' and counts::jsonb ? $1::text"
    );
    if used(ctx, q, id).await? {
        return Err(field_err(
            "id",
            "item.used",
            "this item was used, so it can only be hidden",
        ));
    }
    for c in st::list_all(
        ctx,
        "stock",
        "price_change",
        Some(json!({ "item": id.to_string() })),
        &[],
    )
    .await?
    {
        st::delete(
            ctx,
            "stock",
            "price_change",
            st::id_of(&c)?,
            st::version_of(&c),
        )
        .await?;
    }
    st::delete(ctx, "stock", "item", id, st::version_of(&record)).await?;
    Ok(json!({ "ok": true }))
}

/// `sb_stock.warehouse.delete`.
pub async fn warehouse(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = id_input(&input, "id")?
        .ok_or_else(|| field_err("id", "validation", "choose a warehouse"))?;
    let record = st::get(ctx, "stock", "warehouse", id).await?;
    if id == main_warehouse(ctx).await? {
        return Err(field_err(
            "id",
            "warehouse.default",
            "choose another default warehouse first",
        ));
    }
    let t = |app: &str, m: &str| sql::table(ctx, app, m);
    let q = format!(
        "select 1 from {} where warehouse = $1 union all select 1 from {} where warehouse = $1 \
         union all select 1 from {} where warehouse = $1 union all select 1 from {} where from_warehouse = $1 or to_warehouse = $1 \
         union all select 1 from {} where warehouse = $1",
        t("stock", "stock_move")?,
        t("trade", "invoice")?,
        t("trade", "invoice_line")?,
        t("stock", "stock_transfer")?,
        t("stock", "stock_count")?,
    );
    if used(ctx, q, id).await? {
        return Err(field_err(
            "id",
            "warehouse.used",
            "this warehouse was used, so it can only be turned off",
        ));
    }
    st::delete(ctx, "stock", "warehouse", id, st::version_of(&record)).await?;
    Ok(json!({ "ok": true }))
}
