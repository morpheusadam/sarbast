//! The module switch (`setup.module_flag`). Optional areas (gold, advanced stock, ...) check
//! their flag at the top of every capability and fail with `module_disabled` when it is off.

use serde_json::json;
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::errors::Code;
use crate::st;

/// The edition profiles a company can run (Settings holds exactly one).
pub const PROFILES: [&str; 3] = ["general", "inventory", "gold"];

/// The company's edition profile. A company that never chose one (created before profiles
/// existed) is migrated by reading the old gold flag: gold on -> `gold`, else `general`.
pub async fn edition_profile(ctx: &Ctx) -> Result<String> {
    match chosen_profile(ctx).await? {
        Some(p) => Ok(p),
        None => legacy_profile(ctx).await,
    }
}

async fn chosen_profile(ctx: &Ctx) -> Result<Option<String>> {
    let rows = st::list(ctx, "setup", "company", None, &[], 1).await?;
    Ok(rows
        .first()
        .and_then(|c| st::str_of(c, "edition_profile"))
        .filter(|p| PROFILES.contains(p))
        .map(str::to_string))
}

async fn legacy_profile(ctx: &Ctx) -> Result<String> {
    let flag = st::find_one(ctx, "setup", "module_flag", json!({ "key": "gold" })).await?;
    let on = flag.map(|r| st::bool_of(&r, "enabled")).unwrap_or(false);
    Ok(if on { "gold" } else { "general" }.to_string())
}

/// True when the module is on. The `gold` module is on exactly when the edition profile is `gold`;
/// other keys read their `setup.module_flag` row (a missing flag is off).
pub async fn is_enabled(ctx: &Ctx, key: &str) -> Result<bool> {
    if key == "gold" {
        return Ok(edition_profile(ctx).await? == "gold");
    }
    let flag = st::find_one(ctx, "setup", "module_flag", json!({ "key": key })).await?;
    Ok(flag.map(|r| st::bool_of(&r, "enabled")).unwrap_or(false))
}

/// Fail with `module_disabled` (param `module`) unless the flag is on. A missing flag is off.
pub async fn require(ctx: &Ctx, key: &str) -> Result<()> {
    if is_enabled(ctx, key).await? {
        Ok(())
    } else {
        Err(Code::ModuleDisabled.with(
            format!("module `{key}` is not enabled"),
            &[("module", key.to_string())],
        ))
    }
}
