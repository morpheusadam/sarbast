//! The audit view (`sb_setup.audit.list`): who did what and when, read from the engine's own
//! `sotun.audit_log` (no table of ours). Read-only: this module has no insert, update or delete.
//!
//! Filters: user, date range (UTC days), document kind (the part of the target before `:`),
//! document id (the part after it) and action. Paged newest first by `before_id`. The capability
//! is `Tier::Admin`, and the policy leaves it to `setup.manager`, which owners and admins hold.

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::util::invalid;

/// Default and largest page size.
pub const DEFAULT_LIMIT: i64 = 50;
pub const MAX_LIMIT: i64 = 200;

type Row = (
    i64,
    Option<Uuid>,
    String,
    String,
    Option<String>,
    Value,
    Option<String>,
    String,
);

/// A `YYYY-MM-DD` day, else a validation error naming `key`.
fn day(input: &Value, key: &str) -> Result<Option<String>> {
    let Some(s) = input.get(key).and_then(Value::as_str).map(str::trim) else {
        return Ok(None);
    };
    if s.is_empty() {
        return Ok(None);
    }
    let b = s.as_bytes();
    let ok = b.len() == 10
        && b.iter().enumerate().all(|(i, c)| {
            if i == 4 || i == 7 {
                *c == b'-'
            } else {
                c.is_ascii_digit()
            }
        });
    let month = s.get(5..7).and_then(|m| m.parse::<u8>().ok()).unwrap_or(0);
    let dom = s.get(8..10).and_then(|m| m.parse::<u8>().ok()).unwrap_or(0);
    if !ok || !(1..=12).contains(&month) || !(1..=31).contains(&dom) {
        return Err(invalid(key, format!("`{key}` must be a YYYY-MM-DD day")));
    }
    Ok(Some(s.to_string()))
}

fn word(input: &Value, key: &str) -> Option<String> {
    input
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// `sb_setup.audit.list`.
pub async fn list(ctx: &Ctx, input: &Value) -> Result<Value> {
    let limit = input
        .get("limit")
        .and_then(Value::as_i64)
        .unwrap_or(DEFAULT_LIMIT)
        .clamp(1, MAX_LIMIT);
    // the answer's `next_before_id` comes back from a client as a number or as text
    let before = input
        .get("before_id")
        .and_then(|v| v.as_i64().or_else(|| v.as_str()?.trim().parse().ok()));
    let user = match word(input, "user_id") {
        Some(s) => Some(Uuid::try_parse(&s).map_err(|_| invalid("user_id", "expected a uuid"))?),
        None => None,
    };
    let from = day(input, "from")?;
    let to = day(input, "to")?;
    let kind = word(input, "kind");
    let doc_id = word(input, "doc_id");
    let action = word(input, "action");

    let mut tx = sarbast_posting::sql::read_tx(ctx).await?;
    let rows: Vec<Row> = sqlx::query_as(
        "select id, user_id, door, action, target, data, request_id,
                to_char(at at time zone 'utc', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')
         from sotun.audit_log
         where tenant_id = sotun.tid()
           and ($1::bigint is null or id < $1)
           and ($2::uuid is null or user_id = $2)
           and ($3::text is null or at >= ($3::date)::timestamp at time zone 'utc')
           and ($4::text is null or at < (($4::date) + 1)::timestamp at time zone 'utc')
           and ($5::text is null or split_part(coalesce(target, ''), ':', 1) = $5)
           and ($6::text is null or split_part(coalesce(target, ''), ':', 2) = $6)
           and ($7::text is null or action = $7)
         order by id desc limit $8",
    )
    .bind(before)
    .bind(user)
    .bind(from)
    .bind(to)
    .bind(kind)
    .bind(doc_id)
    .bind(action)
    .bind(limit)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;

    let next = if rows.len() as i64 == limit {
        rows.last().map(|r| r.0)
    } else {
        None
    };
    let items: Vec<Value> = rows
        .into_iter()
        .map(
            |(id, user_id, door, action, target, data, request_id, at)| {
                let t = target.clone().unwrap_or_default();
                let (kind, doc) = t.split_once(':').unwrap_or((t.as_str(), ""));
                json!({
                    "id": id, "at": at, "user_id": user_id, "door": door, "action": action,
                    "target": target, "kind": kind, "doc_id": doc,
                    "data": data, "request_id": request_id,
                })
            },
        )
        .collect();
    Ok(json!({ "items": items, "next_before_id": next }))
}
