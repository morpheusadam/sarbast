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
