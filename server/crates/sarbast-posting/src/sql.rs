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
