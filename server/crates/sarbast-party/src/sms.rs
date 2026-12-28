//! Text messages to parties (TP-011..013): a queue the user sends from their own phone, and the
//! saved message template. No gateway: nothing leaves the server.

use std::collections::HashMap;

use sarbast_posting::st;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::util::{date_input, date_part, field_err, text};

const APP: &str = "party";
const KINDS: [&str; 4] = ["balance", "birthday", "wedding", "special"];
const MAX_BODY: usize = 600;

fn id_in(input: &Value, key: &str) -> Result<Uuid> {
    text(input, key)
        .and_then(|v| Uuid::parse_str(&v).ok())
        .ok_or_else(|| field_err(key, "validation", "a record id is needed"))
}

/// Which message the template is for; default is the balance message.
fn kind_in(input: &Value) -> Result<&'static str> {
    let kind = text(input, "kind").unwrap_or_else(|| "balance".to_string());
    KINDS
        .iter()
        .find(|k| **k == kind)
        .copied()
        .ok_or_else(|| field_err("kind", "validation", "unknown message kind"))
}
fn body_in(input: &Value) -> Result<String> {
    let body = text(input, "body").unwrap_or_default().trim().to_string();
    if body.chars().count() > MAX_BODY {
        return Err(field_err("body", "validation", "the message is too long"));
    }
    Ok(body)
}

fn to_ui(r: &Record, names: &HashMap<Uuid, String>) -> Value {
    let s = |k: &str| st::str_of(r, k).unwrap_or("").to_string();
    let party = Uuid::parse_str(&s("party")).ok();
    json!({
        "id": st::id_of(r).map(|u| u.to_string()).unwrap_or_default(),
        "party_id": s("party"),
        "party_name": party.and_then(|id| names.get(&id).cloned()).unwrap_or_default(),
        "phone": s("phone"),
        "body": s("body"),
        "status": s("status"),
        "created_on": date_part(r, "created_at"),
        "sent_on": s("sent_on"),
    })
}

/// `sb_party.sms.list` `{}` -> `SmsMessage[]`, newest first.
pub async fn list(ctx: &Ctx, _input: Value) -> Result<Value> {
    let names: HashMap<Uuid, String> = st::list_all(ctx, APP, "party", None, &[])
        .await?
        .iter()
        .filter_map(|r| Some((st::id_of(r).ok()?, st::str_of(r, "name")?.to_string())))
        .collect();
    let rows = st::list_all(ctx, APP, "sms", None, &["-created_at"]).await?;
    Ok(Value::Array(
        rows.iter().map(|r| to_ui(r, &names)).collect(),
    ))
}

/// `sb_party.sms.queue` `{party_id, body, phone?}`; the phone defaults to the party's first one.
pub async fn queue(ctx: &Ctx, input: Value) -> Result<Value> {
    let party_id = id_in(&input, "party_id")?;
    let body = body_in(&input)?;
    if body.is_empty() {
        return Err(field_err("body", "required", "write the message"));
    }
    let party = st::get(ctx, APP, "party", party_id).await?;
    let phone = text(&input, "phone")
        .filter(|p| !p.trim().is_empty())
        .or_else(|| st::str_of(&party, "phone").map(str::to_string))
        .filter(|p| !p.is_empty())
        .ok_or_else(|| field_err("phone", "party.sms_no_phone", "this contact has no phone"))?;
    let record = st::rec(json!({
        "party": party_id.to_string(),
        "phone": phone,
        "body": body,
        "status": "queued",
    }));
    let saved = st::create(ctx, APP, "sms", &record, &[]).await?;
    let name = st::str_of(&party, "name").unwrap_or("").to_string();
    Ok(to_ui(&saved, &HashMap::from([(party_id, name)])))
}

/// `sb_party.sms.set_status` `{id, status}`: a waiting message becomes sent or cancelled.
pub async fn set_status(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = id_in(&input, "id")?;
    let status = text(&input, "status").unwrap_or_default();
    if status != "sent" && status != "cancelled" {
        return Err(field_err("status", "validation", "sent or cancelled"));
    }
    let current = st::get(ctx, APP, "sms", id).await?;
    if st::str_of(&current, "status") != Some("queued") {
        return Err(field_err(
            "status",
            "party.sms_not_queued",
            "this message is not waiting any more",
        ));
    }
    let mut patch = json!({ "status": status });
    if status == "sent" {
        patch["sent_on"] = json!(date_input(ctx, &json!({})).await?);
    }
    st::update(
        ctx,
        APP,
        "sms",
        id,
        st::version_of(&current),
        &st::rec(patch),
        &[],
    )
    .await?;
    Ok(json!({ "ok": true }))
}

async fn saved_template(ctx: &Ctx, kind: &str) -> Result<Option<Record>> {
    let filter = json!({ "key": { "eq": kind } });
    Ok(st::list_all(ctx, APP, "sms_template", Some(filter), &[])
        .await?
        .into_iter()
        .next())
}

/// `sb_party.sms.template` `{kind?}` (balance, birthday, wedding, special) -> `{body}`; an empty body means the built-in text.
pub async fn template(ctx: &Ctx, input: Value) -> Result<Value> {
    let saved = saved_template(ctx, kind_in(&input)?).await?;
    let body = saved
        .as_ref()
        .and_then(|r| st::str_of(r, "body"))
        .unwrap_or("");
    Ok(json!({ "body": body }))
}

/// `sb_party.sms.set_template` `{kind?, body}`.
pub async fn set_template(ctx: &Ctx, input: Value) -> Result<Value> {
    let body = body_in(&input)?;
    let kind = kind_in(&input)?;
    let patch = st::rec(json!({ "key": kind, "body": body }));
    match saved_template(ctx, kind).await? {
        Some(r) => {
            st::update(
                ctx,
                APP,
                "sms_template",
                st::id_of(&r)?,
                st::version_of(&r),
                &patch,
                &[],
            )
            .await?;
        }
        None => {
            st::create(ctx, APP, "sms_template", &patch, &[]).await?;
        }
    }
    Ok(json!({ "ok": true }))
}
