//! `sb_setup.number.next`: the number a new record would get, shown on its form. Nothing is taken,
//! so the saved record may get a later one.

use sarbast_posting::{Code, clock, numbering, sql};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

/// `{kind}` -> `{number}`.
pub async fn next(ctx: &Ctx, input: &Value) -> Result<Value> {
    let number = match input["kind"].as_str().unwrap_or("") {
        "item" => sql::next_code(ctx, "stock", "item", "IT-", 3).await?,
        "warehouse" => sql::next_code(ctx, "stock", "warehouse", "WH-", 2).await?,
        "bank" => sarbast_money::cash_accounts::free_code(ctx, "bank").await?,
        // a stock correction is named after its day
        "move" => format!("SC-{}", clock::today(ctx).await?),
        // an expense is a journal entry
        "journal" | "expense" => series(ctx, &["journal"]).await?.unwrap_or_default(),
        k @ ("receipt" | "payment") => series(ctx, &[k, "payment"]).await?.unwrap_or_default(),
        k @ ("sale" | "purchase") => match series(ctx, &[k, "invoice"]).await? {
            Some(n) => n,
            None => first_invoice(ctx, k).await?,
        },
        _ => {
            return Err(Code::Validation.with("unknown kind", &[("field", "kind".into())]));
        }
    };
    Ok(json!({ "number": number }))
}

/// The next number of the first of these series that exists.
async fn series(ctx: &Ctx, keys: &[&str]) -> Result<Option<String>> {
    for key in keys {
        if let Some(n) = numbering::peek(ctx, key).await? {
            return Ok(Some(n));
        }
    }
    Ok(None)
}

/// Without a series the first invoice of a kind starts one after the highest number used.
async fn first_invoice(ctx: &Ctx, kind: &str) -> Result<String> {
    let prefix = if kind == "sale" { "S-" } else { "P-" };
    let t = sql::table(ctx, "trade", "invoice")?;
    let mut tx = sql::read_tx(ctx).await?;
    let max: String = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "select coalesce(max(substr(number, 3)::numeric), 0)::text from {t} \
         where archived_at is null and kind = $1 and number ~ ('^' || $2 || '[0-9]{{1,15}}$')"
    )))
    .bind(kind)
    .bind(prefix)
    .fetch_one(tx.conn())
    .await?;
    tx.commit().await?;
    let next = max.parse::<u64>().unwrap_or(0) + 1;
    Ok(format!("{prefix}{next:06}"))
}
