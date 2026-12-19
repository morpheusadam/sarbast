//! Moadian gateway: the one place that talks to the tax portal. Only a fake gateway exists; no
//! network call is ever made. Every step of a submission is appended to the `einvoice_event` log
//! (never updated), and the `einvoice.status` column is a projection of the last event.
//!
//! The fake answers from markers in the buyer name: `FAKE-REJECT` is rejected with an error list,
//! `FAKE-PENDING` stays pending until inquired, `FAKE-FAIL` is a transport error; anything else is
//! accepted at once.

use sarbast_party::util::{date_input, field_err, text};
use sarbast_posting::st;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::einvoice::{first, id_in, payload, queue, submissions};
use crate::invoice::APP;

/// What the portal said.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Accepted,
    Rejected,
    Pending,
    /// The call itself failed; nothing is known about the invoice.
    Transport,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reply {
    pub outcome: Outcome,
    pub reference: String,
    /// `(code, message)` pairs.
    pub errors: Vec<(String, String)>,
}

/// The portal as the rest of the code sees it. Synchronous on purpose: the fake does no I/O.
pub trait MoadianGateway: Send + Sync {
    fn submit(&self, payload: &Value) -> Reply;
    fn inquire(&self, reference: &str) -> Reply;
}

/// Deterministic stand-in for the tax portal.
pub struct FakeGateway;

impl MoadianGateway for FakeGateway {
    fn submit(&self, payload: &Value) -> Reply {
        let header = &payload["header"];
        let buyer = header["bnm"].as_str().unwrap_or("");
        let reference = format!("FAKE-{}", header["taxid"].as_str().unwrap_or(""));
        let reply = |outcome, reference: &str, errors: Vec<(String, String)>| Reply {
            outcome,
            reference: reference.to_string(),
            errors,
        };
        if buyer.contains("FAKE-REJECT") {
            reply(
                Outcome::Rejected,
                &reference,
                vec![(
                    "FAKE-001".into(),
                    "the buyer's economic code is not registered".into(),
                )],
            )
        } else if buyer.contains("FAKE-PENDING") {
            reply(Outcome::Pending, &reference, vec![])
        } else if buyer.contains("FAKE-FAIL") {
            reply(
                Outcome::Transport,
                "",
                vec![("FAKE-TRANSPORT".into(), "the portal did not answer".into())],
            )
        } else {
            reply(Outcome::Accepted, &reference, vec![])
        }
    }

    fn inquire(&self, reference: &str) -> Reply {
        let known = reference.starts_with("FAKE-");
        Reply {
            outcome: if known {
                Outcome::Accepted
            } else {
                Outcome::Rejected
            },
            reference: reference.to_string(),
            errors: if known {
                vec![]
            } else {
                vec![("FAKE-404".into(), "unknown reference".into())]
            },
        }
    }
}

fn gateway() -> Box<dyn MoadianGateway> {
    Box::new(FakeGateway)
}

/// Buyer type of the portal: 1 natural person, 2 legal person (it has an economic number).
pub fn buyer_type(economic_no: &str) -> u8 {
    if economic_no.trim().is_empty() { 1 } else { 2 }
}

/// Settlement type: 1 cash, 2 credit, 3 part cash part credit.
pub fn settlement(paid: i128, total: i128) -> u8 {
    if total > 0 && paid >= total {
        1
    } else if paid <= 0 {
        2
    } else {
        3
    }
}

/// The log is a chain: queued, sent, then pending / accepted / rejected, or an error that may be
/// sent again. Accepted and rejected end it (a rejected invoice is retried as a NEW submission).
pub fn allowed(last: Option<&str>, next: &str) -> bool {
    matches!(
        (last, next),
        (None, "queued")
            | (Some("queued"), "sent" | "cancelled")
            | (Some("sent"), "pending" | "accepted" | "rejected" | "error")
            | (Some("pending"), "pending" | "accepted" | "rejected")
            | (Some("error"), "sent")
    )
}

/// The `einvoice.status` that mirrors an event, or `None` when the status stays as it is.
pub fn status_of(event: &str) -> Option<&'static str> {
    match event {
        "queued" => Some("queued"),
        "sent" | "pending" => Some("sent"),
        "accepted" => Some("accepted"),
        "rejected" => Some("rejected"),
        "cancelled" => Some("cancelled"),
        _ => None,
    }
}

/// Appends one event. This is the only writer of `einvoice_event`.
pub async fn append(
    ctx: &Ctx,
    einvoice: Uuid,
    event: &str,
    reference: &str,
    errors: &[(String, String)],
) -> Result<Record> {
    let setting = first(ctx, APP, "einvoice_setting").await?;
    let test_mode = setting
        .as_ref()
        .is_none_or(|s| s.get("test_mode").and_then(Value::as_bool).unwrap_or(true));
    let errors: Vec<Value> = errors
        .iter()
        .map(|(c, m)| json!({ "code": c, "message": m }))
        .collect();
    st::create(
        ctx,
        APP,
        "einvoice_event",
        &st::rec(json!({
            "einvoice": einvoice.to_string(),
            "event": event,
            "reference": reference,
            "errors": errors,
            "test_mode": test_mode,
        })),
        &[],
    )
    .await
}

async fn events_of(ctx: &Ctx, id: Uuid) -> Result<Vec<Record>> {
    st::list_all(
        ctx,
        APP,
        "einvoice_event",
        Some(json!({ "einvoice": id.to_string() })),
        &["created_at"],
    )
    .await
}

fn event_ui(r: &Record) -> Value {
    json!({
        "event": st::str_of(r, "event").unwrap_or(""),
        "reference": st::str_of(r, "reference").unwrap_or(""),
        "errors": r.get("errors").cloned().unwrap_or(json!([])),
        "test_mode": st::bool_of(r, "test_mode"),
        "at": st::str_of(r, "created_at").unwrap_or(""),
    })
}

/// `sb_trade.einvoice.events` `{id}` -> `{events}`, oldest first.
pub async fn events(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = id_in(&input, "id")?;
    let rows = events_of(ctx, id).await?;
    Ok(json!({ "events": rows.iter().map(event_ui).collect::<Vec<_>>() }))
}

/// Mirrors an event on the submission row (the projection).
async fn project(ctx: &Ctx, id: Uuid, event: &str, reference: &str, message: &str) -> Result<()> {
    let Some(status) = status_of(event) else {
        // an error leaves the status alone and only carries the message
        let cur = st::get(ctx, APP, "einvoice", id).await?;
        let patch = st::rec(json!({ "message": message }));
        st::update(ctx, APP, "einvoice", id, st::version_of(&cur), &patch, &[]).await?;
        return Ok(());
    };
    let cur = st::get(ctx, APP, "einvoice", id).await?;
    let mut patch = json!({ "status": status, "message": message });
    if !reference.is_empty() {
        patch["reference"] = json!(reference);
    }
    if status == "sent" && st::str_of(&cur, "sent_on").is_none() {
        patch["sent_on"] = json!(date_input(&json!({}))?);
    }
    st::update(
        ctx,
        APP,
        "einvoice",
        id,
        st::version_of(&cur),
        &st::rec(patch),
        &[],
    )
    .await?;
    Ok(())
}

fn message_of(errors: &[(String, String)]) -> String {
    errors
        .iter()
        .map(|(c, m)| format!("{c}: {m}"))
        .collect::<Vec<_>>()
        .join("; ")
        .chars()
        .take(500)
        .collect()
}

async fn record_reply(ctx: &Ctx, id: Uuid, reply: &Reply) -> Result<Value> {
    let event = match reply.outcome {
        Outcome::Accepted => "accepted",
        Outcome::Rejected => "rejected",
        Outcome::Pending => "pending",
        Outcome::Transport => "error",
    };
    append(ctx, id, event, &reply.reference, &reply.errors).await?;
    let message = message_of(&reply.errors);
    project(ctx, id, event, &reply.reference, &message).await?;
    Ok(json!({
        "id": id.to_string(),
        "status": status_of(event).unwrap_or("queued"),
        "event": event,
        "reference": reply.reference,
        "errors": reply.errors.iter()
            .map(|(c, m)| json!({ "code": c, "message": m })).collect::<Vec<_>>(),
    }))
}

async fn test_mode(ctx: &Ctx) -> Result<bool> {
    let s = first(ctx, APP, "einvoice_setting").await?;
    Ok(s.as_ref()
        .is_none_or(|s| s.get("test_mode").and_then(Value::as_bool).unwrap_or(true)))
}

/// Sends a queued submission through the gateway.
async fn do_send(ctx: &Ctx, id: Uuid) -> Result<Value> {
    if !test_mode(ctx).await? {
        return Err(field_err(
            "test_mode",
            "einvoice.live_unavailable",
            "live sending is not available yet; turn test mode on",
        ));
    }
    let sub = st::get(ctx, APP, "einvoice", id).await?;
    let last = events_of(ctx, id).await?;
    let last = last.last().and_then(|e| st::str_of(e, "event"));
    if st::str_of(&sub, "status") != Some("queued") || !allowed(last.or(Some("queued")), "sent") {
        return Err(field_err(
            "id",
            "einvoice.status",
            "only a queued submission can be sent",
        ));
    }
    let doc = payload(ctx, json!({ "id": id.to_string() })).await?;
    append(ctx, id, "sent", "", &[]).await?;
    project(ctx, id, "sent", "", "").await?;
    let reply = gateway().submit(&doc["data"]);
    record_reply(ctx, id, &reply).await
}

/// `sb_trade.einvoice.send` `{id}` or `{invoice_id}`: queue (when needed) and send one submission.
pub async fn send(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = if text(&input, "id").is_some() {
        id_in(&input, "id")?
    } else {
        let invoice_id = id_in(&input, "invoice_id")?;
        let open = submissions(ctx, Some(json!({ "invoice": invoice_id.to_string() }))).await?;
        match open
            .iter()
            .find(|r| st::str_of(r, "status") == Some("queued"))
        {
            Some(r) => st::id_of(r)?,
            None => id_in(
                &queue(ctx, json!({ "invoice_id": invoice_id.to_string() })).await?,
                "id",
            )?,
        }
    };
    do_send(ctx, id).await
}

/// `sb_trade.einvoice.inquire` `{id}`: asks the portal about a pending submission.
pub async fn inquire(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = id_in(&input, "id")?;
    let sub = st::get(ctx, APP, "einvoice", id).await?;
    let evs = events_of(ctx, id).await?;
    let last = evs.last().and_then(|e| st::str_of(e, "event"));
    if st::str_of(&sub, "status") != Some("sent") || last != Some("pending") {
        return Err(field_err(
            "id",
            "einvoice.status",
            "only a pending submission can be inquired",
        ));
    }
    let reference = st::str_of(&sub, "reference").unwrap_or("").to_string();
    let reply = gateway().inquire(&reference);
    record_reply(ctx, id, &reply).await
}

/// `sb_trade.einvoice.retry` `{id}`: a rejected submission is queued again as a NEW record (its
/// log stays as it was); a submission whose send failed is sent again as it is.
pub async fn retry(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = id_in(&input, "id")?;
    let sub = st::get(ctx, APP, "einvoice", id).await?;
    let status = st::str_of(&sub, "status").unwrap_or("");
    let evs = events_of(ctx, id).await?;
    let last = evs.last().and_then(|e| st::str_of(e, "event"));
    match (status, last) {
        ("rejected", _) => {
            let invoice = st::uuid_of(&sub, "invoice").ok_or_else(|| {
                field_err(
                    "id",
                    "einvoice.source",
                    "this submission is not for a sales invoice",
                )
            })?;
            let fresh = queue(ctx, json!({ "invoice_id": invoice.to_string() })).await?;
            do_send(ctx, id_in(&fresh, "id")?).await
        }
        ("sent", Some("error")) | ("queued", Some("error")) => {
            // the failed call left the status at sent: the same record goes out again
            if status == "sent" {
                let cur = st::get(ctx, APP, "einvoice", id).await?;
                st::update(
                    ctx,
                    APP,
                    "einvoice",
                    id,
                    st::version_of(&cur),
                    &st::rec(json!({ "status": "queued" })),
                    &[],
                )
                .await?;
            }
            do_send(ctx, id).await
        }
        _ => Err(field_err(
            "id",
            "einvoice.status",
            "only a rejected or failed submission can be retried",
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc(buyer: &str) -> Value {
        json!({ "header": { "taxid": "T1", "bnm": buyer } })
    }

    #[test]
    fn fake_gateway_is_deterministic() {
        let g = FakeGateway;
        assert_eq!(g.submit(&doc("Ali")).outcome, Outcome::Accepted);
        assert_eq!(g.submit(&doc("Ali")), g.submit(&doc("Ali")));
        assert_eq!(g.submit(&doc("x FAKE-REJECT")).outcome, Outcome::Rejected);
        assert_eq!(g.submit(&doc("x FAKE-REJECT")).errors.len(), 1);
        assert_eq!(g.submit(&doc("FAKE-PENDING")).outcome, Outcome::Pending);
        assert_eq!(g.submit(&doc("FAKE-FAIL")).outcome, Outcome::Transport);
        assert_eq!(g.inquire("FAKE-T1").outcome, Outcome::Accepted);
        assert_eq!(g.inquire("nope").outcome, Outcome::Rejected);
    }

    #[test]
    fn buyer_type_and_settlement() {
        assert_eq!(buyer_type(""), 1);
        assert_eq!(buyer_type("411234567890"), 2);
        assert_eq!(settlement(100, 100), 1);
        assert_eq!(settlement(0, 100), 2);
        assert_eq!(settlement(40, 100), 3);
    }

    #[test]
    fn the_log_is_a_chain() {
        assert!(allowed(None, "queued"));
        assert!(allowed(Some("queued"), "sent"));
        assert!(allowed(Some("sent"), "accepted"));
        assert!(allowed(Some("sent"), "pending"));
        assert!(allowed(Some("pending"), "accepted"));
        assert!(allowed(Some("error"), "sent"));
        assert!(!allowed(Some("accepted"), "sent"));
        assert!(!allowed(Some("rejected"), "sent"));
        assert!(!allowed(Some("queued"), "accepted"));
        assert!(!allowed(None, "sent"));
    }

    #[test]
    fn events_project_onto_statuses() {
        assert_eq!(status_of("pending"), Some("sent"));
        assert_eq!(status_of("accepted"), Some("accepted"));
        assert_eq!(status_of("error"), None);
    }
}
