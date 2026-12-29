//! The shell hello (`sb_setup.system.hello`) and the update check (`sb_setup.system.update`).

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use sarbast_posting::st;

use crate::util;

/// The running server version (the workspace version of this crate).
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// `sb_setup.system.hello`: company name (empty before setup), business date, open drafts, a
/// zero amount in the base unit and the server version.
pub async fn hello(ctx: &Ctx) -> Result<Value> {
    let company = util::company(ctx).await?;
    let name = company
        .as_ref()
        .and_then(|c| st::str_of(c, "name"))
        .unwrap_or("")
        .to_string();
    let date = sarbast_ledger::close::business_date(ctx).await?;
    let drafts = util::draft_count(ctx).await?;
    let unit = util::base_unit(ctx).await?;
    let edition = sarbast_posting::modules::edition_profile(ctx).await?;
    let runs = ["owner", "admin", "trade.manager", "stock.manager"];
    let runs = ctx
        .principal
        .roles
        .iter()
        .any(|r| runs.contains(&r.as_str()));
    let sees_cost = sarbast_posting::shop_roles::sees_cost(ctx, runs).await?;
    Ok(json!({
        "company_name": name,
        "setup_done": company.as_ref().is_some_and(|c| st::bool_of(c, "setup_done")),
        "business_date": util::fmt_date(date),
        "open_documents": drafts.to_string(),
        "sample_amount": util::money(&unit, 0),
        "server_version": VERSION,
        "gold_enabled": edition == "gold",
        "edition_profile": edition,
        // warnings about buy prices quote the figure only to those who may see it
        "sees_cost": sees_cost,
    }))
}

/// `sb_setup.system.update`: this server has no update feed, so it reports its own version as
/// the newest one.
pub fn update() -> Value {
    json!({ "available": false, "version": VERSION, "current": VERSION, "notes": [] })
}
