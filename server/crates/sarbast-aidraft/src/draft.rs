//! The draft capabilities: create, update, preview, discard, list and confirm.
//!
//! `sarbast_posting::st` writes bypass the row-level authorizer, so every function here checks
//! that the draft belongs to the caller. Confirm calls the real Post capability on the Internal
//! door with the caller's own principal, so the user's role decides whether it may post.

use sarbast_posting::{Code, st};
use serde_json::{Map, Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::{Door, Result};
use uuid::Uuid;

use crate::audit;
use crate::settings::{self, minor};

/// Open drafts one user may hold.
pub const OPEN_CAP: usize = 200;
/// Longest source text kept with a draft.
pub const SOURCE_MAX: usize = 600;

fn invalid(field: &str, msg: &str) -> sotun_types::Error {
    Code::Validation.with(msg, &[("field", field.to_string())])
}

fn owner(ctx: &Ctx) -> Result<String> {
    ctx.principal
        .user_id
        .map(|u| u.to_string())
        .ok_or_else(|| Code::AuthRequired.with("sign in first", &[]))
}

fn draft_id(input: &Value) -> Result<Uuid> {
    input
        .get("draft_id")
        .and_then(Value::as_str)
        .and_then(|s| Uuid::parse_str(s).ok())
        .ok_or_else(|| invalid("draft_id", "`draft_id` must be an id"))
}

/// A draft of the caller; someone else's draft is `not_found`.
async fn load_own(ctx: &Ctx, id: Uuid) -> Result<Record> {
    let me = owner(ctx)?;
    let r = st::get(ctx, "aidraft", "ai_draft", id).await?;
    if st::str_of(&r, "owner_user") != Some(me.as_str()) {
        return Err(Code::NotFound.with("no such draft", &[("draft_id", id.to_string())]));
    }
    Ok(r)
}

fn stale(id: Uuid) -> sotun_types::Error {
    Code::StaleVersion.with(
        "the draft changed since it was read",
        &[("draft_id", id.to_string())],
    )
}

fn check_version(input: &Value, r: &Record, id: Uuid) -> Result<()> {
    match input.get("expected_version").and_then(Value::as_i64) {
        Some(v) if v != st::version_of(r) => Err(stale(id)),
        _ => Ok(()),
    }
}

fn valid_date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && s[..4].bytes().all(|c| c.is_ascii_digit())
        && s[5..7].parse::<u32>().is_ok_and(|m| (1..=12).contains(&m))
        && s[8..].parse::<u32>().is_ok_and(|d| (1..=31).contains(&d))
}

/// Check and normalise the payload of a kind: ids are ids, amounts are positive whole minor
/// units (kept as digit strings), the date is `YYYY-MM-DD`, and the kind's required fields exist.
pub fn normalize(kind: &str, payload: &Value) -> Result<Value> {
    let mut p: Map<String, Value> = payload
        .as_object()
        .cloned()
        .ok_or_else(|| invalid("payload", "`payload` must be an object"))?;
    for k in ["party_id", "account_id", "ledger_account_id"] {
        let Some(v) = p.get(k).cloned().filter(|v| !v.is_null()) else {
            continue;
        };
        let u = v
            .as_str()
            .and_then(|s| Uuid::parse_str(s).ok())
            .ok_or_else(|| invalid(k, "must be an id"))?;
        p.insert(k.into(), json!(u.to_string()));
    }
    if let Some(v) = p.get("amount_minor").cloned() {
        let n = minor(&v).filter(|n| *n > 0).ok_or_else(|| {
            invalid(
                "amount_minor",
                "must be a positive whole number of minor units",
            )
        })?;
        p.insert("amount_minor".into(), json!(n.to_string()));
    }
    if let Some(v) = p.get("date").filter(|v| !v.is_null())
        && !v.as_str().is_some_and(valid_date)
    {
        return Err(invalid("date", "must be YYYY-MM-DD"));
    }
    let need = |p: &Map<String, Value>, k: &str| -> Result<()> {
        match p.get(k) {
            Some(v) if !v.is_null() && v.as_str() != Some("") => Ok(()),
            _ => Err(invalid(k, "is required")),
        }
    };
    let need_lines = |p: &Map<String, Value>| -> Result<()> {
        if p.get("lines")
            .and_then(Value::as_array)
            .is_some_and(|a| !a.is_empty())
        {
            Ok(())
        } else {
            Err(invalid("lines", "needs at least one line"))
        }
    };
    match kind {
        "receipt" | "payment" => {
            need(&p, "account_id")?;
            need(&p, "amount_minor")?;
            p.insert("kind".into(), json!(kind));
        }
        "expense" => {
            need(&p, "reason")?;
            need(&p, "amount_minor")?;
            let k = p
                .get("kind")
                .and_then(Value::as_str)
                .unwrap_or("expense")
                .to_string();
            if k != "expense" && k != "income" {
                return Err(invalid("kind", "must be expense or income"));
            }
            p.insert("kind".into(), json!(k));
        }
        "invoice" => need_lines(&p)?,
        "gold_voucher" => {
            need(&p, "party_id")?;
            need_lines(&p)?;
        }
        _ => return Err(invalid("kind", "unknown draft kind")),
    }
    Ok(Value::Object(p))
}

fn amount_of(payload: &Value) -> Option<i128> {
    payload.get("amount_minor").and_then(minor)
}

/// The existing Post-tier save a kind maps to.
fn target(kind: &str, payload: &Value) -> (&'static str, Value) {
    let mut p = payload.clone();
    let cap = match kind {
        "receipt" | "payment" => "sb_money.payment.save",
        "expense" => "sb_money.expense.save",
        "invoice" => {
            if p.get("post").is_none() {
                p["post"] = json!(true);
            }
            "sb_trade.invoice.save"
        }
        _ => "sb_gold.voucher.save",
    };
    (cap, p)
}

fn view(r: &Record) -> Value {
    json!({
        "draft_id": st::id_of(r).map(|u| u.to_string()).unwrap_or_default(),
        "kind": st::str_of(r, "kind").unwrap_or(""),
        "state": st::str_of(r, "status").unwrap_or("open"),
        "summary": st::str_of(r, "summary").unwrap_or(""),
        "source": st::str_of(r, "channel").unwrap_or("app"),
        "created_at": st::str_of(r, "created_at").unwrap_or(""),
        "version": st::version_of(r),
        "payload": r.get("payload").cloned().unwrap_or(Value::Null),
        "result": r.get("result").cloned().unwrap_or(Value::Null),
    })
}

/// Close the inbox item of a draft (done on confirm, rejected on discard).
async fn resolve_inbox(ctx: &Ctx, id: Uuid, decision: &str) -> Result<()> {
    let src = format!("ai_draft:{id}");
    if let Some(item) = st::find_one(ctx, "setup", "inbox_item", json!({ "source": src })).await?
        && st::str_of(&item, "status") == Some("open")
    {
        st::update(
            ctx,
            "setup",
            "inbox_item",
            st::id_of(&item)?,
            st::version_of(&item),
            &st::rec(json!({ "status": decision })),
            &[],
        )
        .await?;
    }
    Ok(())
}

/// `sb_assist.draft.create*`: keep a draft; nothing is posted.
pub async fn create(ctx: &Ctx, input: &Value, kinds: &[&str]) -> Result<Value> {
    let me = owner(ctx)?;
    let kind = input.get("kind").and_then(Value::as_str).unwrap_or("");
    if !kinds.contains(&kind) {
        return Err(invalid("kind", "this draft kind is not allowed here"));
    }
    let payload = normalize(kind, input.get("payload").unwrap_or(&Value::Null))?;
    let text = input
        .get("source_text")
        .and_then(Value::as_str)
        .unwrap_or("");
    if text.chars().count() > SOURCE_MAX {
        return Err(invalid(
            "source_text",
            "the source text is longer than 600 characters",
        ));
    }
    let idem = ctx.idempotency_key.clone().filter(|k| !k.is_empty());
    if let Some(k) = &idem {
        let f = json!({ "owner_user": me, "idem_key": k });
        if let Some(old) = st::find_one(ctx, "aidraft", "ai_draft", f).await? {
            let mut v = view(&old);
            v["replayed"] = json!(true);
            return Ok(v);
        }
    }
    let open = st::list(
        ctx,
        "aidraft",
        "ai_draft",
        Some(json!({ "owner_user": me, "status": "open" })),
        &[],
        OPEN_CAP as u32,
    )
    .await?;
    if open.len() >= OPEN_CAP {
        return Err(Code::Validation.with(
            "too many open drafts: review or discard drafts first",
            &[
                ("reason", "too_many_drafts".to_string()),
                ("cap", OPEN_CAP.to_string()),
            ],
        ));
    }
    let summary = match input
        .get("summary")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        Some(s) => s.chars().take(200).collect::<String>(),
        None => match amount_of(&payload) {
            Some(a) => format!("{kind} {a}"),
            None => kind.to_string(),
        },
    };
    let s = |k: &str| {
        input
            .get(k)
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string()
    };
    let rec = st::create(
        ctx,
        "aidraft",
        "ai_draft",
        &st::rec(json!({
            "kind": kind,
            "status": "open",
            "summary": summary,
            "payload": payload,
            "owner_user": me,
            "channel": audit::channel(ctx),
            "source_text": text,
            "source_text_hash": if text.is_empty() { String::new() } else { audit::hash(text) },
            "model": s("model"),
            "provider": s("provider"),
            "idem_key": idem.clone().unwrap_or_default(),
        })),
        &[],
    )
    .await?;
    let id = st::id_of(&rec)?;
    sarbast_setup::inbox::push(
        ctx,
        "ai_draft",
        "ai_draft_waiting",
        json!({ "draft_id": id.to_string(), "kind": kind, "summary": summary }),
        Some(id),
        &format!("ai_draft:{id}"),
    )
    .await?;
    audit::event(
        ctx,
        &id.to_string(),
        "create",
        "sb_assist.draft.create",
        Some(&rec),
        json!({ "kind": kind }),
    )
    .await?;
    Ok(view(&rec))
}

/// `sb_assist.draft.update`: change an open draft at the version the caller read.
pub async fn update(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = draft_id(input)?;
    let rec = load_own(ctx, id).await?;
    if st::str_of(&rec, "status") != Some("open") {
        return Err(Code::BadTransition.with(
            "only an open draft can change",
            &[("draft_id", id.to_string())],
        ));
    }
    let v = input
        .get("expected_version")
        .and_then(Value::as_i64)
        .ok_or_else(|| invalid("expected_version", "is required"))?;
    if v != st::version_of(&rec) {
        return Err(stale(id));
    }
    let kind = st::str_of(&rec, "kind").unwrap_or("").to_string();
    let mut patch = Map::new();
    if let Some(change) = input.get("payload") {
        let change = change
            .as_object()
            .ok_or_else(|| invalid("payload", "must be an object"))?;
        let mut merged = rec
            .get("payload")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        for (k, x) in change {
            merged.insert(k.clone(), x.clone());
        }
        patch.insert("payload".into(), normalize(&kind, &Value::Object(merged))?);
    }
    if let Some(s) = input.get("summary").and_then(Value::as_str) {
        patch.insert(
            "summary".into(),
            json!(s.chars().take(200).collect::<String>()),
        );
    }
    let new = st::update(ctx, "aidraft", "ai_draft", id, v, &patch, &[]).await?;
    audit::event(
        ctx,
        &id.to_string(),
        "update",
        "sb_assist.draft.update",
        Some(&new),
        json!({}),
    )
    .await?;
    Ok(view(&new))
}

/// `sb_assist.draft.preview`: readable lines, the journal confirm would post, blocking problems.
pub async fn preview(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = draft_id(input)?;
    let rec = load_own(ctx, id).await?;
    let kind = st::str_of(&rec, "kind").unwrap_or("");
    let payload = rec.get("payload").cloned().unwrap_or(Value::Null);
    let mut blocking: Vec<String> = vec![];
    if st::str_of(&rec, "status") != Some("open") {
        blocking.push("not_open".into());
    }
    if let Err(e) = normalize(kind, &payload) {
        blocking.push(e.to_string());
    }
    let mut lines = vec![format!("Kind: {kind}")];
    let text = |k: &str| payload.get(k).and_then(Value::as_str).map(String::from);
    for (k, label) in [
        ("party_id", "Party"),
        ("account_id", "Account"),
        ("date", "Date"),
        ("reason", "Reason"),
    ] {
        if let Some(t) = text(k) {
            lines.push(format!("{label}: {t}"));
        }
    }
    let amount = amount_of(&payload);
    if let Some(a) = amount {
        lines.push(format!("Amount: {a} (minor units)"));
    }
    if let Some(n) = payload.get("lines").and_then(Value::as_array) {
        lines.push(format!("Lines: {}", n.len()));
    }
    // the cash side of a money draft: what confirming would post, in minor units
    let journal = match (kind, amount) {
        ("receipt", Some(a)) => json!([
            { "side": "debit", "ref": "account", "amount_minor": a.to_string() },
            { "side": "credit", "ref": "party", "amount_minor": a.to_string() }]),
        ("payment", Some(a)) => json!([
            { "side": "debit", "ref": "party", "amount_minor": a.to_string() },
            { "side": "credit", "ref": "account", "amount_minor": a.to_string() }]),
        ("expense", Some(a)) => {
            let income = payload.get("kind").and_then(Value::as_str) == Some("income");
            let (d, c) = if income {
                ("account", "income")
            } else {
                ("expense", "account")
            };
            json!([
                { "side": "debit", "ref": d, "amount_minor": a.to_string() },
                { "side": "credit", "ref": c, "amount_minor": a.to_string() }])
        }
        _ => json!([]),
    };
    Ok(json!({
        "draft_id": id.to_string(),
        "version": st::version_of(&rec),
        "lines": lines,
        "journal": journal,
        "blocking": blocking,
    }))
}

/// `sb_assist.draft.discard`: mark discarded; the row stays.
pub async fn discard(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = draft_id(input)?;
    let rec = load_own(ctx, id).await?;
    match st::str_of(&rec, "status") {
        Some("discarded") => {
            let mut v = view(&rec);
            v["replayed"] = json!(true);
            return Ok(v);
        }
        Some("open") => {}
        _ => {
            return Err(Code::BadTransition.with(
                "a confirmed draft cannot be discarded",
                &[("draft_id", id.to_string())],
            ));
        }
    }
    check_version(input, &rec, id)?;
    let reason = input.get("reason").and_then(Value::as_str).unwrap_or("");
    let new = st::update(
        ctx,
        "aidraft",
        "ai_draft",
        id,
        st::version_of(&rec),
        &st::rec(json!({ "status": "discarded", "discard_reason": reason.chars().take(200).collect::<String>() })),
        &[],
    )
    .await?;
    resolve_inbox(ctx, id, "rejected").await?;
    audit::event(
        ctx,
        &id.to_string(),
        "discard",
        "sb_assist.draft.discard",
        Some(&new),
        json!({ "reason": reason }),
    )
    .await?;
    Ok(view(&new))
}

/// `sb_assist.draft.list`: the caller's own drafts, newest first.
pub async fn list(ctx: &Ctx, input: &Value) -> Result<Value> {
    let me = owner(ctx)?;
    let state = input.get("state").and_then(Value::as_str).unwrap_or("open");
    let limit = input
        .get("limit")
        .and_then(Value::as_u64)
        .unwrap_or(20)
        .clamp(1, 50) as usize;
    let mut f = json!({ "owner_user": me });
    if state != "any" {
        f["status"] = json!(state);
    }
    let mut rows = st::list_all(ctx, "aidraft", "ai_draft", Some(f), &[]).await?;
    rows.sort_by(|a, b| st::str_of(b, "created_at").cmp(&st::str_of(a, "created_at")));
    let rows: Vec<Value> = rows
        .iter()
        .take(limit)
        .map(|r| {
            let mut v = view(r);
            if let Some(o) = v.as_object_mut() {
                o.remove("payload");
                o.remove("result");
            }
            v
        })
        .collect();
    Ok(json!({ "drafts": rows }))
}

/// The AI and MCP doors may confirm only as the ai.* settings allow; people in the app always
/// confirm under their own role.
async fn gate(ctx: &Ctx, id: Uuid, rec: &Record, input: &Value) -> Result<()> {
    if !matches!(ctx.door, Door::Ai | Door::Mcp) {
        return Ok(());
    }
    let s = settings::load(ctx).await?;
    let kind = st::str_of(rec, "kind").unwrap_or("");
    let said = input.get("user_said_yes").and_then(Value::as_bool) == Some(true);
    let amount = rec.get("payload").and_then(amount_of);
    let why = if !s.allow_confirm {
        Some("ai.allow_confirm is off")
    } else if !said {
        Some("the user has not said yes")
    } else if !s.allowed_kinds.iter().any(|k| k == kind) {
        Some("this kind is for people to confirm")
    } else if amount.is_none_or(|a| s.max_confirm_minor <= 0 || a > s.max_confirm_minor) {
        Some("the amount is above ai.max_confirm_minor")
    } else {
        None
    };
    if let Some(why) = why {
        audit::event(
            ctx,
            &id.to_string(),
            "confirm_refused",
            "sb_assist.draft.confirm",
            Some(rec),
            json!({ "why": why }),
        )
        .await?;
        return Err(Code::Forbidden.with(
            format!("needs_human: {why}"),
            &[
                ("reason", "needs_human".to_string()),
                ("draft_id", id.to_string()),
                ("review_url", "/inbox".to_string()),
            ],
        ));
    }
    Ok(())
}

async fn confirm_in_unit(ctx: &Ctx, id: Uuid, rec: &Record) -> Result<Value> {
    let kind = st::str_of(rec, "kind").unwrap_or("");
    let payload = rec.get("payload").cloned().unwrap_or(Value::Null);
    let (cap, input) = target(kind, &payload);
    let inner = ctx
        .internal()
        .with_idempotency_key(Some(format!("aidraft:{id}")));
    let out = ctx.kernel().execute(inner, cap, input).await?;
    let new = st::update(
        ctx,
        "aidraft",
        "ai_draft",
        id,
        st::version_of(rec),
        &st::rec(json!({ "status": "confirmed", "result": out })),
        &[],
    )
    .await?;
    resolve_inbox(ctx, id, "done").await?;
    let by_tool = matches!(ctx.door, Door::Ai | Door::Mcp);
    audit::event(
        ctx,
        &id.to_string(),
        "confirm",
        cap,
        Some(&new),
        json!({ "confirmed_by_tool": by_tool }),
    )
    .await?;
    Ok(out)
}

/// `sb_assist.draft.confirm`: post the draft through the normal save under the caller's role.
pub async fn confirm(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = draft_id(input)?;
    let rec = load_own(ctx, id).await?;
    match st::str_of(&rec, "status") {
        Some("confirmed") => {
            return Ok(json!({
                "draft_id": id.to_string(), "state": "confirmed", "replayed": true,
                "result": rec.get("result").cloned().unwrap_or(Value::Null),
            }));
        }
        Some("open") => {}
        _ => {
            return Err(Code::BadTransition
                .with("this draft was discarded", &[("draft_id", id.to_string())]));
        }
    }
    check_version(input, &rec, id)?;
    gate(ctx, id, &rec, input).await?;
    // the save and the status change commit together; a refused save leaves the draft open
    let out = sotun_engine::unit(ctx, confirm_in_unit(ctx, id, &rec)).await?;
    Ok(
        json!({ "draft_id": id.to_string(), "state": "confirmed", "replayed": false, "result": out }),
    )
}
