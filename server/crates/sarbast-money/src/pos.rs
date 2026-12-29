//! Card terminals (POS, G2): one `PosTerminal` interface, a deterministic `FakeTerminal` for tests
//! and demos, and unimplemented slots for the real bank protocols (Sadad, Behpardakht, PEC) that
//! would talk over LAN or serial. No network, keys or card data live here.
//!
//! A card charge is an attempt that starts `pending` and closes once. A receipt is posted through
//! `payments::save` only when the terminal answers approved; every step is appended to
//! `pos_attempt_log`, which is never updated or removed.
use std::collections::BTreeMap;

use sarbast_posting::records::{self, INVOICE};
use sarbast_posting::{Code, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::*;
use crate::payments;

/// What a terminal answers for a request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// The cardholder has not finished yet.
    Waiting,
    Approved {
        rrn: String,
        trace_no: String,
        masked_card: String,
        terminal_id: String,
    },
    Declined {
        reason: String,
    },
    TimedOut,
    Cancelled,
}

/// What a terminal is asked to take.
#[derive(Debug, Clone)]
pub struct PosRequest {
    pub attempt: Uuid,
    pub amount_minor: i128,
    pub terminal_id: String,
    pub trace_no: String,
    /// The fake adapter's scenario: approve, decline, timeout, cancel or hold. Real adapters ignore it.
    pub scenario: String,
}

/// The adapter interface. Implementations must not block on the network inside tests.
pub trait PosTerminal: Send + Sync {
    /// Sends the amount to the device. Normally answers `Waiting`.
    fn begin(&self, req: &PosRequest) -> std::result::Result<Outcome, String>;
    /// Asks the device how the attempt stands.
    fn poll(&self, req: &PosRequest) -> std::result::Result<Outcome, String>;
    /// The operator aborts the attempt on the device.
    fn cancel(&self, req: &PosRequest) -> std::result::Result<Outcome, String>;
}

/// The scenario a fake terminal plays for an amount when none is named: the last three digits of
/// the minor amount choose it (900 hold, 901 decline, 902 timeout, 903 cardholder cancel).
pub fn scenario_for(amount_minor: i128) -> &'static str {
    match amount_minor.rem_euclid(1000) {
        900 => "hold",
        901 => "decline",
        902 => "timeout",
        903 => "cancel",
        _ => "approve",
    }
}

/// A 12 digit retrieval reference number derived from the attempt id, so tests can repeat it.
pub fn fake_rrn(attempt: Uuid) -> String {
    let n = attempt.as_u128() % 1_000_000_000_000;
    format!("{n:012}")
}

/// A card shown by its last four digits only.
pub fn fake_card(attempt: Uuid) -> String {
    let n = (attempt.as_u128() >> 40) % 10_000;
    format!("**** **** **** {n:04}")
}

/// Deterministic stand-in for a card terminal.
pub struct FakeTerminal;

impl PosTerminal for FakeTerminal {
    fn begin(&self, _req: &PosRequest) -> std::result::Result<Outcome, String> {
        Ok(Outcome::Waiting)
    }
    fn poll(&self, req: &PosRequest) -> std::result::Result<Outcome, String> {
        Ok(match req.scenario.as_str() {
            "hold" => Outcome::Waiting,
            "decline" => Outcome::Declined {
                reason: "fake decline: insufficient funds".into(),
            },
            "timeout" => Outcome::TimedOut,
            "cancel" => Outcome::Cancelled,
            _ => Outcome::Approved {
                rrn: fake_rrn(req.attempt),
                trace_no: req.trace_no.clone(),
                masked_card: fake_card(req.attempt),
                terminal_id: req.terminal_id.clone(),
            },
        })
    }
    fn cancel(&self, _req: &PosRequest) -> std::result::Result<Outcome, String> {
        Ok(Outcome::Cancelled)
    }
}

/// A real bank protocol that is not written yet: every call says so.
pub struct Unimplemented(pub &'static str);

impl PosTerminal for Unimplemented {
    fn begin(&self, _req: &PosRequest) -> std::result::Result<Outcome, String> {
        Err(format!("the {} adapter is not implemented yet", self.0))
    }
    fn poll(&self, _req: &PosRequest) -> std::result::Result<Outcome, String> {
        Err(format!("the {} adapter is not implemented yet", self.0))
    }
    fn cancel(&self, _req: &PosRequest) -> std::result::Result<Outcome, String> {
        Err(format!("the {} adapter is not implemented yet", self.0))
    }
}

/// Adapter codes a terminal row may name. Only `fake` works; the rest are slots.
pub const ADAPTERS: [&str; 4] = ["fake", "sadad", "behpardakht", "pec"];

fn adapter_for(code: &str) -> Box<dyn PosTerminal> {
    if code == "fake" {
        return Box::new(FakeTerminal);
    }
    // Live skeletons: OFF unless flagged and keyed, and no HTTP transport is compiled in.
    match crate::pos_live::LivePos::from_env(code) {
        Some(t) => Box::new(t),
        None => Box::new(Unimplemented("pec")),
    }
}
fn bad(path: &str, msg: &str) -> sotun_types::Error {
    field_err(Code::Validation, path, "validation", msg)
}

fn terminal_ui(r: &Record) -> Result<Value> {
    Ok(json!({
        "id": st::id_of(r)?,
        "code": st::str_of(r, "code").unwrap_or(""),
        "label": st::str_of(r, "label").unwrap_or(""),
        "adapter": st::str_of(r, "adapter").unwrap_or("fake"),
        "link": st::str_of(r, "link").unwrap_or("none"),
        "host": st::str_of(r, "host").unwrap_or(""),
        "port": st::int_of(r, "port").unwrap_or(0),
        "serial_port": st::str_of(r, "serial_port").unwrap_or(""),
        "terminal_id": st::str_of(r, "terminal_id").unwrap_or(""),
        "cash_account_id": st::uuid_of(r, "cash_account"),
        "active": st::bool_of(r, "active"),
        "note": st::str_of(r, "note").unwrap_or(""),
    }))
}

async fn unit_code(ctx: &Ctx, r: &Record) -> String {
    match st::uuid_of(r, "unit") {
        Some(u) => Units::default().code(ctx, u).await.unwrap_or_default(),
        None => String::new(),
    }
}

async fn attempt_ui(ctx: &Ctx, r: &Record) -> Result<Value> {
    let unit = unit_code(ctx, r).await;
    Ok(json!({
        "id": st::id_of(r)?,
        "terminal_id": st::uuid_of(r, "terminal"),
        "party_id": st::uuid_of(r, "party"),
        "invoice_id": st::uuid_of(r, "invoice"),
        "date": st::str_of(r, "date").unwrap_or(""),
        "amount": money(&unit, st::minor_of(r, "amount_minor")),
        "state": st::str_of(r, "state").unwrap_or("pending"),
        "trace_no": st::str_of(r, "trace_no").unwrap_or(""),
        "rrn": st::str_of(r, "rrn").unwrap_or(""),
        "masked_card": st::str_of(r, "masked_card").unwrap_or(""),
        "terminal_code": st::str_of(r, "terminal_code").unwrap_or(""),
        "reason": st::str_of(r, "reason").unwrap_or(""),
        "payment_id": st::uuid_of(r, "payment"),
    }))
}

/// `sb_money.pos.terminals` `{}`: the configured terminals.
pub async fn terminals(ctx: &Ctx, _input: &Value) -> Result<Value> {
    let rows = st::list_all(ctx, APP, "pos_terminal", None, &["code"]).await?;
    Ok(Value::Array(
        rows.iter().map(terminal_ui).collect::<Result<Vec<_>>>()?,
    ))
}

fn short(input: &Value, key: &str, max: usize) -> Option<String> {
    in_str(input, key)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().count() <= max)
        .map(str::to_string)
}

/// `sb_money.pos.terminal_save` `{id?, code, label, adapter, link?, host?, port?, serial_port?,
/// terminal_id, cash_account_id, active?, note?}`: add or change a terminal.
pub async fn terminal_save(ctx: &Ctx, input: &Value) -> Result<Value> {
    let code = short(input, "code", 40).ok_or_else(|| bad("code", "give a short code"))?;
    let label = short(input, "label", 120).ok_or_else(|| bad("label", "give a name"))?;
    let adapter = in_str(input, "adapter").unwrap_or("fake");
    if !ADAPTERS.contains(&adapter) {
        return Err(bad("adapter", "unknown terminal type"));
    }
    let link = in_str(input, "link").unwrap_or("none");
    if !["lan", "serial", "none"].contains(&link) {
        return Err(bad("link", "link must be lan, serial or none"));
    }
    let port = in_minor(input, "port").unwrap_or(0);
    if !(0..=65_535).contains(&port) {
        return Err(bad("port", "0 to 65535"));
    }
    let tid = short(input, "terminal_id", 40)
        .ok_or_else(|| bad("terminal_id", "give the terminal id printed on the device"))?;
    let acc = cash_acc(ctx, in_uuid(input, "cash_account_id"), "cash_account_id").await?;
    let body = json!({
        "code": code,
        "label": label,
        "adapter": adapter,
        "link": link,
        "host": in_str(input, "host").unwrap_or("").trim(),
        "port": i64::try_from(port).unwrap_or(0),
        "serial_port": in_str(input, "serial_port").unwrap_or("").trim(),
        "terminal_id": tid,
        "cash_account": acc.id.to_string(),
        "active": input.get("active").and_then(Value::as_bool).unwrap_or(true),
        "note": in_str(input, "note").unwrap_or(""),
    });
    let saved = match in_uuid(input, "id") {
        Some(id) => {
            let cur = st::get(ctx, APP, "pos_terminal", id).await?;
            st::update(
                ctx,
                APP,
                "pos_terminal",
                id,
                st::version_of(&cur),
                &st::rec(body),
                &[],
            )
            .await?
        }
        None => st::create(ctx, APP, "pos_terminal", &st::rec(body), &[]).await?,
    };
    terminal_ui(&saved)
}

/// Appends one row to the attempt log. Nothing ever updates or removes these rows.
async fn log(
    ctx: &Ctx,
    attempt: Uuid,
    terminal: Uuid,
    event: &str,
    state: &str,
    detail: &str,
) -> Result<()> {
    st::create(
        ctx,
        APP,
        "pos_attempt_log",
        &st::rec(json!({
            "attempt": attempt.to_string(),
            "terminal": terminal.to_string(),
            "event": event,
            "state": state,
            "detail": detail.chars().take(200).collect::<String>(),
            "actor": "",
        })),
        &[],
    )
    .await?;
    Ok(())
}

fn request_of(attempt: &Record, terminal: &Record) -> Result<PosRequest> {
    let amount = st::minor_of(attempt, "amount_minor");
    let scenario = match st::str_of(attempt, "scenario").filter(|s| !s.is_empty()) {
        Some(s) => s.to_string(),
        None => scenario_for(amount).to_string(),
    };
    Ok(PosRequest {
        attempt: st::uuid_of(attempt, "id").map_or_else(|| st::id_of(attempt), Ok)?,
        amount_minor: amount,
        terminal_id: st::str_of(terminal, "terminal_id")
            .unwrap_or("")
            .to_string(),
        trace_no: st::str_of(attempt, "trace_no").unwrap_or("").to_string(),
        scenario,
    })
}

/// Closes a pending attempt with the terminal's answer. A closed attempt is returned as it is, so
/// polling twice, or cancelling after approval, never posts a second receipt.
async fn finalize(ctx: &Ctx, id: Uuid, outcome: Outcome) -> Result<Value> {
    let cur = st::get(ctx, APP, "pos_attempt", id).await?;
    if st::str_of(&cur, "state") != Some("pending") || outcome == Outcome::Waiting {
        return attempt_ui(ctx, &cur).await;
    }
    let terminal_id = st::uuid_of(&cur, "terminal").unwrap_or_default();
    let (state, patch, detail) = match &outcome {
        Outcome::Approved {
            rrn,
            trace_no,
            masked_card,
            terminal_id: tid,
        } => (
            "approved",
            json!({ "state": "approved", "rrn": rrn, "trace_no": trace_no, "masked_card": masked_card, "terminal_code": tid }),
            format!("rrn {rrn}"),
        ),
        Outcome::Declined { reason } => (
            "declined",
            json!({ "state": "declined", "reason": reason }),
            reason.clone(),
        ),
        Outcome::TimedOut => (
            "timeout",
            json!({ "state": "timeout", "reason": "the terminal did not answer in time" }),
            "timeout".to_string(),
        ),
        _ => (
            "cancelled",
            json!({ "state": "cancelled", "reason": "cancelled" }),
            "cancelled".to_string(),
        ),
    };
    // Claim first, post second, all in one unit: the version-checked claim lets exactly one caller
    // through, so a concurrent second finalize posts nothing, and a failed receipt rolls the claim back.
    let done = sotun_engine::unit(ctx, async {
        let claimed = match st::update(
            ctx,
            APP,
            "pos_attempt",
            id,
            st::version_of(&cur),
            &st::rec(patch),
            &[],
        )
        .await
        {
            Ok(r) => r,
            Err(e) if st::is_stale(&e) => return Ok(None),
            Err(e) => return Err(e),
        };
        let mut saved = claimed;
        let mut receipt_no = None;
        if let Outcome::Approved { rrn, .. } = &outcome {
            let terminal = st::get(ctx, APP, "pos_terminal", terminal_id).await?;
            let receipt = payments::save_in_open_unit(
                ctx,
                &json!({
                    "kind": "receipt",
                    "party_id": st::uuid_of(&cur, "party").map(|u| u.to_string()),
                    "account_id": st::uuid_of(&terminal, "cash_account").map(|u| u.to_string()),
                    "date": st::str_of(&cur, "date").unwrap_or(""),
                    "amount_minor": st::minor_of(&cur, "amount_minor").to_string(),
                    "method": "card",
                    "reference": rrn,
                    "memo": st::str_of(&terminal, "label").unwrap_or(""),
                    "invoice_id": st::uuid_of(&cur, "invoice").map(|u| u.to_string()),
                }),
            )
            .await?;
            saved = st::update(
                ctx,
                APP,
                "pos_attempt",
                id,
                st::version_of(&saved),
                &st::rec(json!({ "payment": receipt["id"].clone() })),
                &[],
            )
            .await?;
            receipt_no = receipt
                .get("number")
                .and_then(Value::as_str)
                .map(str::to_string);
        }
        log(ctx, id, terminal_id, state, state, &detail).await?;
        if let Some(n) = receipt_no {
            log(ctx, id, terminal_id, "receipt_posted", state, &n).await?;
        }
        Ok(Some(saved))
    })
    .await?;
    match done {
        Some(saved) => attempt_ui(ctx, &saved).await,
        None => {
            let now = st::get(ctx, APP, "pos_attempt", id).await?;
            attempt_ui(ctx, &now).await
        }
    }
}

async fn load(ctx: &Ctx, input: &Value) -> Result<(Uuid, Record, Record)> {
    let id = in_uuid(input, "id").ok_or_else(|| bad("id", "an id is required"))?;
    let attempt = st::get(ctx, APP, "pos_attempt", id).await?;
    let tid = st::uuid_of(&attempt, "terminal").unwrap_or_default();
    let terminal = st::get(ctx, APP, "pos_terminal", tid).await?;
    Ok((id, attempt, terminal))
}

fn adapter_err(e: String) -> sotun_types::Error {
    bad("terminal_id", &e)
}

/// `sb_money.pos.charge` `{terminal_id, party_id, amount_minor, unit?, invoice_id?, date?, scenario?}`:
/// sends an amount to a terminal. The attempt is pending until `poll`; nothing is posted yet.
/// `scenario` is honoured by the fake adapter only.
pub async fn charge(ctx: &Ctx, input: &Value) -> Result<Value> {
    let tid =
        in_uuid(input, "terminal_id").ok_or_else(|| bad("terminal_id", "choose a terminal"))?;
    let terminal = st::get(ctx, APP, "pos_terminal", tid).await?;
    if !st::bool_of(&terminal, "active") {
        return Err(bad("terminal_id", "this terminal is switched off"));
    }
    let amount = in_minor(input, "amount_minor")
        .filter(|a| *a > 0)
        .ok_or_else(|| bad("amount_minor", "give an amount above zero"))?;
    let party =
        in_uuid(input, "party_id").ok_or_else(|| bad("party_id", "choose the party who pays"))?;
    st::get(ctx, "party", "party", party).await?;
    payments::customer_money_only(ctx, input).await?;
    let date = in_date(ctx, input, "date").await?;
    let acc = cash_acc(ctx, st::uuid_of(&terminal, "cash_account"), "terminal_id").await?;
    check_unit(input, &acc, "unit")?;
    let adapter = st::str_of(&terminal, "adapter")
        .unwrap_or("fake")
        .to_string();
    let scenario = in_str(input, "scenario")
        .filter(|s| {
            adapter == "fake" && ["approve", "decline", "timeout", "cancel", "hold"].contains(s)
        })
        .unwrap_or("");
    if let Some(inv_id) = in_uuid(input, "invoice_id") {
        let inv = match records::get(ctx, &INVOICE, inv_id).await {
            Ok(r) => r,
            Err(e) if is_code(&e, Code::NotFound) => {
                return Err(field_err(
                    Code::NotFound,
                    "invoice_id",
                    "not_found",
                    "the invoice does not exist",
                ));
            }
            Err(e) => return Err(e),
        };
        if st::uuid_of(&inv, "party") != Some(party) {
            return Err(field_err(
                Code::Validation,
                "invoice_id",
                "money.invoice_party",
                "the invoice belongs to another party",
            ));
        }
    }
    // a counter on the terminal row (locked by the increment): two charges never share a trace number
    let seq = st::int_of(
        &st::increment(ctx, APP, "pos_terminal", tid, "trace_seq", 1).await?,
        "trace_seq",
    )
    .unwrap_or(1);
    let rec = st::rec(json!({
        "terminal": tid.to_string(),
        "party": party.to_string(),
        "invoice": in_uuid(input, "invoice_id").map(|u| u.to_string()),
        "date": date,
        "unit": acc.unit_id.map(|u| u.to_string()),
        "amount_minor": st::minor_json(amount),
        "state": "pending",
        "trace_no": format!("{seq:06}"),
        "terminal_code": st::str_of(&terminal, "terminal_id").unwrap_or(""),
        "scenario": scenario,
    }));
    let made = st::create(ctx, APP, "pos_attempt", &rec, &[]).await?;
    let id = st::id_of(&made)?;
    log(
        ctx,
        id,
        tid,
        "requested",
        "pending",
        &format!("amount {amount}"),
    )
    .await?;
    let req = request_of(&made, &terminal)?;
    match adapter_for(&adapter).begin(&req) {
        Ok(out) => finalize(ctx, id, out).await,
        Err(e) => {
            finalize(ctx, id, Outcome::Declined { reason: e.clone() }).await?;
            Err(adapter_err(e))
        }
    }
}

/// `sb_money.pos.poll` `{id}`: asks the terminal how a pending attempt stands and closes it when
/// the terminal has answered. Closed attempts are returned unchanged.
pub async fn poll(ctx: &Ctx, input: &Value) -> Result<Value> {
    let (id, attempt, terminal) = load(ctx, input).await?;
    if st::str_of(&attempt, "state") != Some("pending") {
        return attempt_ui(ctx, &attempt).await;
    }
    let req = request_of(&attempt, &terminal)?;
    let adapter = st::str_of(&terminal, "adapter").unwrap_or("fake");
    let out = adapter_for(adapter).poll(&req).map_err(adapter_err)?;
    if out == Outcome::Waiting {
        log(
            ctx,
            id,
            st::uuid_of(&attempt, "terminal").unwrap_or_default(),
            "polled",
            "pending",
            "waiting",
        )
        .await?;
    }
    finalize(ctx, id, out).await
}

/// `sb_money.pos.cancel` `{id}`: the operator cancels a pending attempt. A closed one stays as it is.
pub async fn cancel(ctx: &Ctx, input: &Value) -> Result<Value> {
    let (id, attempt, terminal) = load(ctx, input).await?;
    if st::str_of(&attempt, "state") != Some("pending") {
        return attempt_ui(ctx, &attempt).await;
    }
    let req = request_of(&attempt, &terminal)?;
    let adapter = st::str_of(&terminal, "adapter").unwrap_or("fake");
    let out = adapter_for(adapter).cancel(&req).map_err(adapter_err)?;
    finalize(ctx, id, out).await
}

/// `sb_money.pos.attempts` `{state?, terminal_id?, date?}`: attempts, newest first.
pub async fn attempts(ctx: &Ctx, input: &Value) -> Result<Value> {
    let rows = filtered(ctx, input).await?;
    let mut out = Vec::new();
    for r in &rows {
        out.push(attempt_ui(ctx, r).await?);
    }
    Ok(Value::Array(out))
}

async fn filtered(ctx: &Ctx, input: &Value) -> Result<Vec<Record>> {
    let mut f = serde_json::Map::new();
    if let Some(s) = in_str(input, "state")
        .filter(|s| ["pending", "approved", "declined", "timeout", "cancelled"].contains(s))
    {
        f.insert("state".into(), json!({ "eq": s }));
    }
    if let Some(t) = in_uuid(input, "terminal_id") {
        f.insert("terminal".into(), json!({ "eq": t.to_string() }));
    }
    if input.get("date").and_then(Value::as_str).is_some() {
        f.insert(
            "date".into(),
            json!({ "eq": in_date(ctx, input, "date").await? }),
        );
    }
    let f = if f.is_empty() {
        None
    } else {
        Some(Value::Object(f))
    };
    st::list_all(ctx, APP, "pos_attempt", f, &["-date", "-created_at"]).await
}

/// `sb_money.pos.log` `{attempt_id?}`: the append-only log, oldest first.
pub async fn log_list(ctx: &Ctx, input: &Value) -> Result<Value> {
    let f = in_uuid(input, "attempt_id").map(|a| json!({ "attempt": { "eq": a.to_string() } }));
    let rows = st::list_all(ctx, APP, "pos_attempt_log", f, &["created_at"]).await?;
    Ok(Value::Array(
        rows.iter()
            .map(|r| {
                Ok(json!({
                    "id": st::id_of(r)?,
                    "attempt_id": st::uuid_of(r, "attempt"),
                    "terminal_id": st::uuid_of(r, "terminal"),
                    "event": st::str_of(r, "event").unwrap_or(""),
                    "state": st::str_of(r, "state").unwrap_or(""),
                    "detail": st::str_of(r, "detail").unwrap_or(""),
                }))
            })
            .collect::<Result<Vec<_>>>()?,
    ))
}

/// `sb_money.pos.settlement` `{date?, terminal_id?, bank_total_minor?}`: the day's terminal report
/// to match against the bank. Only approved attempts count toward the total; with the bank's figure
/// the report shows the difference (bank minus terminals).
pub async fn settlement(ctx: &Ctx, input: &Value) -> Result<Value> {
    let date = in_date(ctx, input, "date").await?;
    let mut q = json!({ "date": date });
    if let Some(t) = in_uuid(input, "terminal_id") {
        q["terminal_id"] = json!(t.to_string());
    }
    let rows = filtered(ctx, &q).await?;
    let mut by: BTreeMap<Uuid, Vec<&Record>> = BTreeMap::new();
    for r in &rows {
        by.entry(st::uuid_of(r, "terminal").unwrap_or_default())
            .or_default()
            .push(r);
    }
    let mut terminals = Vec::new();
    let mut grand: i128 = 0;
    for (tid, list) in by {
        let t = st::get(ctx, APP, "pos_terminal", tid).await?;
        let unit = unit_code(ctx, list[0]).await;
        let (mut total, mut approved) = (0i128, 0usize);
        let (mut declined, mut timeout, mut cancelled, mut pending) = (0, 0, 0, 0);
        let mut lines = Vec::new();
        for r in list.iter().rev() {
            match st::str_of(r, "state").unwrap_or("pending") {
                "approved" => {
                    approved += 1;
                    total += st::minor_of(r, "amount_minor");
                    lines.push(attempt_ui(ctx, r).await?);
                }
                "declined" => declined += 1,
                "timeout" => timeout += 1,
                "cancelled" => cancelled += 1,
                _ => pending += 1,
            }
        }
        grand += total;
        terminals.push(json!({
            "terminal_id": tid,
            "label": st::str_of(&t, "label").unwrap_or(""),
            "terminal_code": st::str_of(&t, "terminal_id").unwrap_or(""),
            "approved_count": approved,
            "approved_total": money(&unit, total),
            "declined": declined,
            "timeout": timeout,
            "cancelled": cancelled,
            "pending": pending,
            "lines": lines,
        }));
    }
    let bank = in_minor(input, "bank_total_minor");
    Ok(json!({
        "date": date,
        "terminals": terminals,
        "approved_total_minor": grand.to_string(),
        "bank_total_minor": bank.map(|b| b.to_string()),
        "difference_minor": bank.map(|b| (b - grand).to_string()),
    }))
}
