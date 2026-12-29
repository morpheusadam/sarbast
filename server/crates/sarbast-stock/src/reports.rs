//! Stock valuation as a `ReportResult`: quantity on hand as of `to` (from the posted moves) at
//! the item's current moving-average cost.

use std::collections::HashMap;

use rust_decimal::Decimal;
use sarbast_party::util::{base_unit_code, dec_str, money};
use sarbast_posting::{Code, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::moves::value_of;

/// Input schema: `from` and `to` required; strict (`id` is an optional report id).
pub fn schema() -> Value {
    json!({
        "type": "object",
        "required": ["from", "to"],
        "additionalProperties": false,
        "properties": {
            "id": { "type": "string" },
            "from": { "type": "string", "format": "date" },
            "to": { "type": "string", "format": "date" }
        }
    })
}

fn col(key: &str, label: &str, kind: &str) -> Value {
    json!({ "key": key, "label": label, "kind": kind })
}

/// `sb_stock.report.stock_valuation`.
pub async fn valuation(ctx: &Ctx, input: &Value) -> Result<Value> {
    // the whole report is cost: in the shop only for those who may see it
    if !sarbast_posting::shop_roles::sees_cost(ctx, true).await? {
        return Err(Code::Forbidden.with("your role does not see what goods cost", &[]));
    }
    let date = |k: &str| -> Result<String> {
        sarbast_posting::posting::check_date(input.get(k).and_then(Value::as_str).unwrap_or(""))
    };
    let (from, to) = (date("from")?, date("to")?);
    if from > to {
        return Err(Code::Validation.with("`from` is after `to`", &[("field", "from".into())]));
    }
    let unit = base_unit_code(ctx).await?;
    let sm = sql::table(ctx, "stock", "stock_move")?;
    let q = format!(
        "select item, coalesce(sum(case when direction = 'in' then qty else -qty end), 0)::text \
         from {sm} where state = 'posted' and archived_at is null and \"date\" <= $1::date \
         group by item"
    );
    let mut tx = sql::read_tx(ctx).await?;
    let rows: Vec<(Uuid, String)> = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .bind(&to)
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    let on_hand: HashMap<Uuid, Decimal> = rows
        .into_iter()
        .map(|(id, n)| (id, n.parse().unwrap_or(Decimal::ZERO)))
        .collect();
    let mut total = 0i128;
    let mut out = Vec::new();
    for r in st::list_all(ctx, "stock", "item", None, &["code"]).await? {
        let qty = on_hand
            .get(&st::id_of(&r)?)
            .copied()
            .unwrap_or(Decimal::ZERO);
        if qty.is_zero() {
            continue;
        }
        let cost = st::minor_of(&r, "cost_minor");
        let value = value_of(qty, cost);
        total += value;
        out.push(json!({
            "code": st::str_of(&r, "code").unwrap_or(""),
            "name": st::str_of(&r, "name").unwrap_or(""),
            "qty": dec_str(qty),
            "cost": money(&unit, cost),
            "value": money(&unit, value),
        }));
    }
    Ok(json!({
        "id": input.get("id").and_then(Value::as_str).unwrap_or("stock_valuation"),
        "from": from,
        "to": to,
        "columns": [
            col("code", "code", "text"),
            col("name", "item", "text"),
            col("qty", "on_hand", "qty"),
            col("cost", "unit_cost", "money"),
            col("value", "value", "money"),
        ],
        "rows": out,
        "totals": { "code": "", "name": "", "qty": "", "cost": "", "value": money(&unit, total) },
        "chart": null,
    }))
}
