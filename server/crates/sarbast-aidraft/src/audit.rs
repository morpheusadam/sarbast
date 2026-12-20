//! The append-only audit trail of the AI drafts (`aidraft.ai_draft_event`).

use sarbast_posting::st;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::{Door, Result};

/// `ai` or `mcp` for those doors, `app` for everything else.
pub fn channel(ctx: &Ctx) -> &'static str {
    match ctx.door {
        Door::Ai => "ai",
        Door::Mcp => "mcp",
        _ => "app",
    }
}

/// SHA-256 of a text, as hex.
pub fn hash(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>()
}

/// Append one event. `draft` is the draft row when there is one.
pub async fn event(
    ctx: &Ctx,
    draft_id: &str,
    action: &str,
    capability: &str,
    draft: Option<&Record>,
    detail: Value,
) -> Result<()> {
    let s = |k: &str| {
        draft
            .and_then(|d| st::str_of(d, k))
            .unwrap_or("")
            .to_string()
    };
    st::create(
        ctx,
        "aidraft",
        "ai_draft_event",
        &st::rec(json!({
            "draft": draft_id,
            "action": action,
            "channel": channel(ctx),
            "actor": ctx.principal.user_id.map(|u| u.to_string()).unwrap_or_default(),
            "capability": capability,
            "text_hash": s("source_text_hash"),
            "model": s("model"),
            "provider": s("provider"),
            "detail": detail,
        })),
        &[],
    )
    .await?;
    Ok(())
}
