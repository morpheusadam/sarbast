//! The inbox (`sb_setup.inbox.list`, `sb_setup.inbox.resolve`).
//!
//! Stored items are `setup.inbox_item` rows that other areas add with [`push`]. While drafts are
//! waiting, the list also carries one reminder for the business date (`draft_reminder:<date>`)
//! that is not stored until it is resolved; resolving it stores it with its status, so it does
//! not come back that day.

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use sarbast_ledger::accounts::AccRow;
use sarbast_posting::{Code, st};
use sotun_store::Record;

use crate::util::{self, invalid};

/// Most stored items listed.
pub const LIMIT: u32 = 200;
/// Id prefix of the virtual draft reminder.
pub const DRAFT_REMINDER: &str = "draft_reminder:";

/// Add an item once per `source` (a stable key such as `trade.invoice:<id>:discount`). Returns
/// false when an item with that source already exists.
pub async fn push(
    ctx: &Ctx,
    kind: &str,
    code: &str,
    params: Value,
    doc_id: Option<Uuid>,
    source: &str,
) -> Result<bool> {
    if st::find_one(ctx, "setup", "inbox_item", json!({ "source": source }))
        .await?
        .is_some()
    {
        return Ok(false);
    }
    st::create(
        ctx,
        "setup",
        "inbox_item",
        &st::rec(json!({
            "kind": kind,
            "code": code,
            "params": params,
            "doc_id": doc_id.map(|d| d.to_string()),
            "status": "open",
            "source": source,
        })),
        &[],
    )
    .await?;
    Ok(true)
}

fn item(r: &Record) -> Value {
    let doc = st::str_of(r, "doc_id").filter(|s| !s.is_empty());
    json!({
        "id": st::id_of(r).map(|u| u.to_string()).unwrap_or_default(),
        "kind": st::str_of(r, "kind").unwrap_or("exception"),
        "code": st::str_of(r, "code").unwrap_or(""),
        "params": r.get("params").filter(|v| v.is_object()).cloned().unwrap_or_else(|| json!({})),
        "created_at": st::str_of(r, "created_at").unwrap_or(""),
        "doc_id": doc,
        "status": st::str_of(r, "status").unwrap_or("open"),
    })
}

/// Every listed item, newest first: the draft reminder (when due) then the stored items.
/// `balances` are the account sums to the business date, when the caller already has them.
pub async fn items(ctx: &Ctx, balances: Option<&[AccRow]>) -> Result<Vec<Value>> {
    let stored = st::list(ctx, "setup", "inbox_item", None, &["-created_at"], LIMIT).await?;
    let date = util::fmt_date(sarbast_ledger::close::business_date(ctx).await?);
    let reminder = format!("{DRAFT_REMINDER}{date}");
    let mut out = Vec::new();
    if !stored
        .iter()
        .any(|r| st::str_of(r, "source") == Some(reminder.as_str()))
    {
        let drafts = util::draft_count(ctx).await?;
        if drafts > 0 {
            out.push(json!({
                "id": reminder,
                "kind": "exception",
                "code": "draft_reminder",
                "params": { "count": drafts.to_string() },
                "created_at": format!("{date}T00:00:00Z"),
                "doc_id": null,
                "status": "open",
            }));
        }
    }
    for odd in crate::oddities::find(ctx, balances).await? {
        if !stored
            .iter()
            .any(|r| st::str_of(r, "source") == odd["id"].as_str())
        {
            out.push(odd);
        }
    }
    out.extend(stored.iter().map(item));
    Ok(out)
}

/// `sb_setup.inbox.list`.
pub async fn list(ctx: &Ctx) -> Result<Value> {
    Ok(Value::Array(items(ctx, None).await?))
}

/// `sb_setup.inbox.resolve`.
pub async fn resolve(ctx: &Ctx, input: &Value) -> Result<Value> {
    let decision = input.get("decision").and_then(Value::as_str).unwrap_or("");
    if decision != "done" && decision != "rejected" {
        return Err(invalid("decision", "`decision` must be done or rejected"));
    }
    let id = input.get("id").and_then(Value::as_str).unwrap_or("").trim();
    if let Ok(uuid) = Uuid::parse_str(id) {
        let r = st::get(ctx, "setup", "inbox_item", uuid).await?;
        if st::str_of(&r, "status") != Some("open") {
            return Err(Code::BadTransition.with(
                "this inbox item is already resolved",
                &[("id", id.to_string())],
            ));
        }
        st::update(
            ctx,
            "setup",
            "inbox_item",
            uuid,
            st::version_of(&r),
            &st::rec(json!({ "status": decision })),
            &[],
        )
        .await?;
    } else if id.starts_with(crate::oddities::PREFIX) {
        // A computed warning: keep what it said, so it stays dismissed and readable.
        let Some(odd) = crate::oddities::find(ctx, None)
            .await?
            .into_iter()
            .find(|v| v["id"] == id)
        else {
            return Err(Code::NotFound.with("no such inbox item", &[("id", id.to_string())]));
        };
        push(
            ctx,
            "exception",
            odd["code"].as_str().unwrap_or(""),
            odd["params"].clone(),
            odd["doc_id"].as_str().and_then(|d| Uuid::parse_str(d).ok()),
            id,
        )
        .await?;
        let stored = st::find_one(ctx, "setup", "inbox_item", json!({ "source": id }))
            .await?
            .ok_or_else(|| Code::NotFound.with("no such inbox item", &[("id", id.to_string())]))?;
        st::update(
            ctx,
            "setup",
            "inbox_item",
            st::id_of(&stored)?,
            st::version_of(&stored),
            &st::rec(json!({ "status": decision })),
            &[],
        )
        .await?;
    } else if let Some(date) = id.strip_prefix(DRAFT_REMINDER) {
        if util::parse_date(date).is_none() {
            return Err(Code::NotFound.with("no such inbox item", &[("id", id.to_string())]));
        }
        if st::find_one(ctx, "setup", "inbox_item", json!({ "source": id }))
            .await?
            .is_some()
        {
            return Err(Code::BadTransition.with(
                "this inbox item is already resolved",
                &[("id", id.to_string())],
            ));
        }
        let drafts = util::draft_count(ctx).await?;
        st::create(
            ctx,
            "setup",
            "inbox_item",
            &st::rec(json!({
                "kind": "exception",
                "code": "draft_reminder",
                "params": { "count": drafts.to_string() },
                "status": decision,
                "source": id,
            })),
            &[],
        )
        .await?;
    } else {
        return Err(Code::NotFound.with("no such inbox item", &[("id", id.to_string())]));
    }
    Ok(json!({ "ok": true }))
}

/// `sb_setup.inbox.resolve_many`: resolves every open stored item of one `code` (a rule's matches)
/// in one go, for "approve all rule matches". Only stored `approval` items qualify, so exceptions
/// and the draft reminder are never swept up by accident. Returns how many were resolved.
pub async fn resolve_many(ctx: &Ctx, input: &Value) -> Result<Value> {
    let decision = input.get("decision").and_then(Value::as_str).unwrap_or("");
    if decision != "done" && decision != "rejected" {
        return Err(invalid("decision", "`decision` must be done or rejected"));
    }
    let code = input
        .get("code")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if code.is_empty() {
        return Err(invalid(
            "code",
            "`code` names the rule whose matches are resolved",
        ));
    }
    let stored = st::list(ctx, "setup", "inbox_item", None, &["-created_at"], LIMIT).await?;
    let mut resolved = 0u32;
    for r in stored.iter().filter(|r| {
        st::str_of(r, "status") == Some("open")
            && st::str_of(r, "kind") == Some("approval")
            && st::str_of(r, "code") == Some(code)
    }) {
        let Ok(uuid) = st::id_of(r) else { continue };
        st::update(
            ctx,
            "setup",
            "inbox_item",
            uuid,
            st::version_of(r),
            &st::rec(json!({ "status": decision })),
            &[],
        )
        .await?;
        resolved += 1;
    }
    Ok(json!({ "ok": true, "resolved": resolved }))
}
