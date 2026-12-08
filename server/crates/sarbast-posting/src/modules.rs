//! The module switch (`setup.module_flag`). Optional areas (gold, advanced stock, ...) check
//! their flag at the top of every capability and fail with `module_disabled` when it is off.

use serde_json::json;
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::errors::Code;
use crate::st;

/// True when the flag exists and is enabled.
pub async fn is_enabled(ctx: &Ctx, key: &str) -> Result<bool> {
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
