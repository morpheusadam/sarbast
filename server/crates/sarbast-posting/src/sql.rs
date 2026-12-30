//! Direct SQL for reports. Records are written through the store; heavy read queries (trial
//! balance, ledger, ageing, stock valuation) run as SQL against the tenant tables inside a
//! transaction that carries the row-level-security scope of the caller.
//!
//! ```ignore
//! let mut tx = sarbast_posting::sql::read_tx(&ctx).await?;
//! let t = sarbast_posting::sql::table(&ctx, "ledger", "journal_line")?;
//! let e = sarbast_posting::sql::table(&ctx, "ledger", "journal_entry")?;
//! let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
//!     "select l.account, sum(l.base_debit_minor) d from {t} l join {e} e on e.id = l.entry \
//!      where e.state in {} group by l.account", sarbast_posting::sql::COUNTED_STATES)))
//!     .fetch_all(tx.conn()).await?;
//! tx.commit().await?;
//! ```

use futures_util::{StreamExt, TryStreamExt};
use sotun_db::Tx;
use sotun_kernel::Ctx;
use sotun_store::names::{qt, schema_name};
use sotun_types::{Error, Result};
use sqlx::PgPool;

/// Entry states that count in every report (SB-10 as clarified in docs/decisions/glue.md).
///
/// A reversal is a posted mirror entry and the original becomes `reversed`; both must count, so
/// the pair nets to zero. Counting only `posted` would drop the original and double the mirror.
pub const COUNTED_STATES: &str = "('posted','reversed')";

/// Quoted `"t_<tenant>"."<app>_<model>"` of the caller's workspace.
pub fn table(ctx: &Ctx, app: &str, model: &str) -> Result<String> {
    let tenant = ctx.principal.tenant_id.ok_or_else(|| {
        Error::bad_request("tenant.required").detail("this call needs an active workspace")
    })?;
    Ok(qt(&schema_name(tenant), &format!("{app}_{model}")))
}

/// Make sure the tenant schema exists. The store creates it lazily on its first call, so a cheap
/// read forces it before raw SQL touches the tables.
pub async fn ensure_schema(ctx: &Ctx) -> Result<()> {
    crate::st::list(ctx, "ledger", "unit", None, &[], 1).await?;
    Ok(())
}

/// A read-only transaction scoped to the caller's workspace. Commit it when done.
pub async fn read_tx(ctx: &Ctx) -> Result<Tx> {
    ensure_schema(ctx).await?;
    let pool = ctx.resource::<PgPool>()?;
    let mut tx = sotun_db::begin(&pool, &ctx.principal).await?;
    // inside a unit of work the read joins the unit's one transaction; "read only" would last
    // for the rest of that transaction and refuse the unit's own later writes
    if !sotun_db::in_unit() {
        sqlx::query("set transaction read only")
            .execute(tx.conn())
            .await?;
    }
    // row security hides the row counts from the planner, so its cost guesses on a large shop
    // start the compiler, which takes seconds for a query that runs in milliseconds
    sqlx::query("set local jit = off")
        .execute(tx.conn())
        .await?;
    Ok(tx)
}

/// Hold the books for the rest of the caller's transaction: every posting holds them shared, every
/// close holds them alone (`alone`). Without it an entry that passed the period check just before
/// a close would land in the closed period, and two year closes would each book the same profit.
/// Call it before reading what the decision rests on, and inside a unit of work: outside one the
/// hold ends with this call.
pub async fn hold_books(ctx: &Ctx, alone: bool) -> Result<()> {
    hold(ctx, "books", alone).await
}

/// Above this many rows at once one hold covers them all: a server's lock table is small
/// (`max_locks_per_transaction`, 64 by default).
const MANY_ROWS: usize = 500;

/// Hold these rows (`invoice:<id>`, `item:<id>`) until the unit ends, in the order given.
pub async fn hold_rows(ctx: &Ctx, rows: &[String]) -> Result<()> {
    if rows.len() > MANY_ROWS {
        return hold_all_rows(ctx).await;
    }
    if rows.is_empty() || holds_all_rows(ctx).await? {
        return Ok(());
    }
    hold(ctx, "rows", false).await?;
    for row in rows {
        hold(ctx, row, true).await?;
    }
    Ok(())
}

/// One hold in place of every [`hold_rows`], for work over a whole file of documents. Take it
/// before the unit holds any single row.
pub async fn hold_all_rows(ctx: &Ctx) -> Result<()> {
    hold(ctx, "rows", true).await
}

async fn holds_all_rows(ctx: &Ctx) -> Result<bool> {
    let pool = ctx.resource::<PgPool>()?;
    let mut tx = sotun_db::begin(&pool, &ctx.principal).await?;
    let held = sqlx::query_scalar(
        "select exists(select 1 from pg_locks where locktype = 'advisory' and objsubid = 1 \
         and pid = pg_backend_pid() and mode = 'ExclusiveLock' \
         and ((classid::bigint << 32) | objid::bigint) = hashtextextended($1, 0))",
    )
    .bind(lock_name(ctx, "rows"))
    .fetch_one(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(held)
}

fn lock_name(ctx: &Ctx, what: &str) -> String {
    format!(
        "sarbast.{what}:{}",
        ctx.principal.tenant_id.unwrap_or_default()
    )
}

/// Hold `what` for the rest of the caller's transaction, alone or shared; see [`hold_books`].
pub async fn hold(ctx: &Ctx, what: &str, alone: bool) -> Result<()> {
    let pool = ctx.resource::<PgPool>()?;
    let mut tx = sotun_db::begin(&pool, &ctx.principal).await?;
    let f = if alone {
        "pg_advisory_xact_lock"
    } else {
        "pg_advisory_xact_lock_shared"
    };
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "select {f}(hashtextextended($1, 0))"
    )))
    .bind(lock_name(ctx, what))
    .execute(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Every record of a model that meets `only`, in the order of the column `by` (then id), for the
/// lists that hand a whole master table to the screen. The store's paging walks the index from its
/// start again for every page, so the matching ids come in order from one query and the records are
/// fetched by id. `only` is a fixed SQL condition of the caller, never typed text.
pub async fn all_in_order(
    ctx: &Ctx,
    app: &str,
    model: &str,
    only: &str,
    by: &'static str,
) -> Result<Vec<sotun_store::Record>> {
    let t = table(ctx, app, model)?;
    let mut tx = read_tx(ctx).await?;
    let order: Vec<uuid::Uuid> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "select id from {t} where archived_at is null and ({only}) order by {by}, id"
    )))
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    // a few pages at once; inside a unit of work they share its one connection, so one at a time
    let at_once = if sotun_db::in_unit() {
        1
    } else {
        PAGES_AT_ONCE
    };
    let pages: Vec<_> = order
        .chunks(sotun_store::MAX_LIMIT as usize)
        .map(|ids| page_of(ctx, app, model, ids))
        .collect();
    let pages: Vec<Vec<sotun_store::Record>> = futures_util::stream::iter(pages)
        .buffered(at_once)
        .try_collect()
        .await?;
    Ok(pages.into_iter().flatten().collect())
}

/// Pages of [`all_in_order`] read side by side, each on its own connection.
const PAGES_AT_ONCE: usize = 4;

/// The records `ids`, in that order.
async fn page_of(
    ctx: &Ctx,
    app: &str,
    model: &str,
    ids: &[uuid::Uuid],
) -> Result<Vec<sotun_store::Record>> {
    let f = serde_json::json!({ "id": { "in": ids } });
    let found = crate::st::list(ctx, app, model, Some(f), &[], sotun_store::MAX_LIMIT).await?;
    let mut found: std::collections::HashMap<uuid::Uuid, sotun_store::Record> = found
        .into_iter()
        .filter_map(|r| Some((crate::st::id_of(&r).ok()?, r)))
        .collect();
    Ok(ids.iter().filter_map(|id| found.remove(id)).collect())
}

/// The code the next record gets: `prefix` and one more than the highest number used with it, at
/// least `width` digits. One query, however long the table is.
pub async fn next_code(
    ctx: &Ctx,
    app: &str,
    model: &str,
    prefix: &str,
    width: usize,
) -> Result<String> {
    let t = table(ctx, app, model)?;
    let mut tx = read_tx(ctx).await?;
    let max: String = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "select coalesce(max(substr(code, length($1) + 1)::numeric), 0)::text from {t} \
         where archived_at is null and starts_with(code, $1) \
           and substr(code, length($1) + 1) ~ '^[0-9]{{1,18}}$'"
    )))
    .bind(prefix)
    .fetch_one(tx.conn())
    .await?;
    tx.commit().await?;
    let next = max.parse::<u64>().unwrap_or(0) + 1;
    Ok(format!("{prefix}{next:0width$}"))
}

/// One column, as text, of the records with these ids, in one query however many there are.
pub async fn column_of(
    ctx: &Ctx,
    app: &str,
    model: &str,
    column: &'static str,
    ids: &[uuid::Uuid],
) -> Result<std::collections::HashMap<uuid::Uuid, String>> {
    if ids.is_empty() {
        return Ok(Default::default());
    }
    let t = table(ctx, app, model)?;
    let mut tx = read_tx(ctx).await?;
    let rows: Vec<(uuid::Uuid, String)> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "select id, coalesce({column}::text, '') from {t} \
         where id = any($1) and archived_at is null"
    )))
    .bind(ids)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(rows.into_iter().collect())
}
