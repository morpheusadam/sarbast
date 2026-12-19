//! The last-used projection of parties (`party.party_use`): when each party last appeared on a
//! counted entry and how many entries it is on. It only feeds the person search order, so it is
//! written best-effort after a post and can always be rebuilt from the journal (append-only
//! history is read, never changed).

use serde_json::json;
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::st;

const APP: &str = "party";
const MODEL: &str = "party_use";

/// Note that a party was just used on an entry posted at `at` (RFC 3339). Keeps the latest
/// time and adds one to the count. Errors are logged and dropped: a missed touch only makes the
/// search order slightly stale until the next rebuild.
pub async fn touch(ctx: &Ctx, parties: &[Uuid], at: &str) {
    for p in parties {
        if let Err(e) = touch_one(ctx, *p, at).await {
            tracing::warn!(party = %p, error = %e, "party_use touch failed");
        }
    }
}

async fn touch_one(ctx: &Ctx, party: Uuid, at: &str) -> Result<()> {
    for _ in 0..3 {
        let found = st::find_one(ctx, APP, MODEL, json!({ "party": party.to_string() })).await?;
        if let Some(r) = found {
            let last = st::str_of(&r, "last_used_at").unwrap_or("");
            let count = r.get("use_count").and_then(count_of).unwrap_or(0) + 1;
            let mut patch = Record::new();
            if last < at {
                patch.insert("last_used_at".into(), json!(at));
            }
            patch.insert("use_count".into(), json!(count));
            match st::update(
                ctx,
                APP,
                MODEL,
                st::id_of(&r)?,
                st::version_of(&r),
                &patch,
                &[],
            )
            .await
            {
                Ok(_) => return Ok(()),
                Err(e) if st::is_duplicate(&e) => continue,
                Err(e) => return Err(crate::errors::map_store(e)),
            }
        }
        let mut r = Record::new();
        r.insert("party".into(), json!(party.to_string()));
        r.insert("last_used_at".into(), json!(at));
        r.insert("use_count".into(), json!(1));
        match st::create(ctx, APP, MODEL, &r, &[]).await {
            Ok(_) => return Ok(()),
            Err(e) if st::is_duplicate(&e) => continue,
            Err(e) => return Err(crate::errors::map_store(e)),
        }
    }
    Ok(())
}

fn count_of(v: &serde_json::Value) -> Option<i64> {
    v.as_i64()
        .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
}

/// Set a party's row to exactly these values (used by the rebuild).
pub async fn set(ctx: &Ctx, party: Uuid, at: &str, count: i64) -> Result<()> {
    let found = st::find_one(ctx, APP, MODEL, json!({ "party": party.to_string() })).await?;
    let mut r = Record::new();
    r.insert("last_used_at".into(), json!(at));
    r.insert("use_count".into(), json!(count));
    if let Some(old) = found {
        st::update(
            ctx,
            APP,
            MODEL,
            st::id_of(&old)?,
            st::version_of(&old),
            &r,
            &[],
        )
        .await
        .map_err(crate::errors::map_store)?;
    } else {
        r.insert("party".into(), json!(party.to_string()));
        st::create(ctx, APP, MODEL, &r, &[])
            .await
            .map_err(crate::errors::map_store)?;
    }
    Ok(())
}
