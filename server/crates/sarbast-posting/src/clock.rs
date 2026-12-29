//! The shop's calendar day. A shop in Erbil or Tehran is hours ahead of UTC, so a document made
//! after its midnight belongs to its own new day, not to the server's.

use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::sql;

/// The zone of a country preset, used until the profile stores its own.
pub fn preset_zone(preset: &str) -> &'static str {
    match preset {
        "krg" => "Asia/Baghdad",
        "iran" => "Asia/Tehran",
        _ => "UTC",
    }
}

/// Whether the database knows `zone` as an IANA time zone name.
pub async fn is_zone(ctx: &Ctx, zone: &str) -> Result<bool> {
    let mut tx = sql::read_tx(ctx).await?;
    let known: bool =
        sqlx::query_scalar("select exists (select 1 from pg_timezone_names where name = $1)")
            .bind(zone)
            .fetch_one(tx.conn())
            .await?;
    tx.commit().await?;
    Ok(known)
}
/// The time zone the shop's clock runs in.
pub async fn zone(ctx: &Ctx) -> Result<String> {
    let c = sql::table(ctx, "setup", "company")?;
    let p = sql::table(ctx, "setup", "country_profile")?;
    let mut tx = sql::read_tx(ctx).await?;
    let found: Option<(Option<String>, Option<String>)> =
        sqlx::query_as(sqlx::AssertSqlSafe(format!(
            "select c.country_profile::text, \
                    (select p.data ->> 'time_zone' from {p} p \
                     where p.code = c.country_profile and p.archived_at is null limit 1) \
             from {c} c where c.archived_at is null order by c.id limit 1"
        )))
        .fetch_optional(tx.conn())
        .await?;
    let (preset, stored) = found.unwrap_or_default();
    let zone = stored
        .filter(|z| !z.is_empty())
        .unwrap_or_else(|| preset_zone(preset.as_deref().unwrap_or_default()).to_string());
    tx.commit().await?;
    Ok(zone)
}

/// Today (`YYYY-MM-DD`) in the time zone of the company's country profile; UTC without one.
pub async fn today(ctx: &Ctx) -> Result<String> {
    let zone = zone(ctx).await?;
    let mut tx = sql::read_tx(ctx).await?;
    let day: String = sqlx::query_scalar("select (now() at time zone $1)::date::text")
        .bind(zone)
        .fetch_one(tx.conn())
        .await?;
    tx.commit().await?;
    Ok(day)
}
