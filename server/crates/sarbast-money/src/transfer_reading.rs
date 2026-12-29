//! Transfer reading: a creditor gives an account to be paid, our debtors take parts of it and
//! deposit there. Only a deposit announcement moves money: it lowers what we owe the creditor and
//! what the payer owes us, in one posted entry. Amounts are in the base unit.

use std::collections::{HashMap, HashSet};

use sarbast_posting::errors::map_store;
use sarbast_posting::records;
use sarbast_posting::{AccountRef, Code, EntryDraft, LineDraft, keys, post, reverse, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::{Error, Result};
use uuid::Uuid;

use crate::common::*;

const BAD: &str = "validation";

fn bad(path: &str, issue: &str, msg: &str) -> Error {
    field_err(Code::Validation, path, issue, msg)
}

fn amount_in(input: &Value) -> Result<i128> {
    in_minor(input, "amount_minor")
        .filter(|a| *a > 0)
        .ok_or_else(|| bad("amount", BAD, "give an amount above zero"))
}

fn over(open: i128) -> Error {
    bad("amount", "over_allocation", &format!("only {open} is left"))
}

async fn party_of(ctx: &Ctx, input: &Value) -> Result<Record> {
    let required = || bad("party_id", "money.party_required", "choose a party");
    let id = in_uuid(input, "party_id").ok_or_else(required)?;
    match st::get(ctx, "party", "party", id).await {
        Ok(r) => Ok(r),
        Err(e) if is_code(&e, Code::NotFound) => Err(required()),
        Err(e) => Err(e),
    }
}

async fn open_request(ctx: &Ctx, input: &Value) -> Result<Record> {
    let id =
        in_uuid(input, "request_id").ok_or_else(|| bad("request_id", BAD, "choose a request"))?;
    let r = records::get(ctx, &TRANSFER_REQUEST, id).await?;
    let state = st::str_of(&r, "state").unwrap_or("");
    if state != "open" {
        return Err(Code::BadTransition.with(
            "the request is not open",
            &[("from", state.to_string()), ("to", "open".into())],
        ));
    }
    Ok(r)
}

/// What one payer took, deposited and gave back.
#[derive(Default, Clone, Copy)]
struct Share {
    assigned: i128,
    announced: i128,
    cancelled: i128,
}

impl Share {
    fn pending(self) -> i128 {
        self.assigned - self.announced - self.cancelled
    }
}

async fn rows_of(ctx: &Ctx, request: Uuid) -> Result<Vec<Record>> {
    st::list_all(
        ctx,
        APP,
        "transfer_assignment",
        Some(json!({ "request": request.to_string() })),
        &["date"],
    )
    .await
}

fn shares(rows: &[Record]) -> HashMap<Uuid, Share> {
    let mut out: HashMap<Uuid, Share> = HashMap::new();
    for r in rows {
        if st::str_of(r, "state") == Some("void") {
            continue;
        }
        let Some(p) = st::uuid_of(r, "payer") else {
            continue;
        };
        let s = out.entry(p).or_default();
        let a = st::minor_of(r, "amount_minor");
        match st::str_of(r, "kind") {
            Some("assign") => s.assigned += a,
            Some("announce") => s.announced += a,
            Some("cancel") => s.cancelled += a,
            _ => {}
        }
    }
    out
}

async fn set_request_state(ctx: &Ctx, id: Uuid, state: &str) -> Result<()> {
    records::modify(ctx, &TRANSFER_REQUEST, id, |_| {
        st::rec(json!({ "state": state }))
    })
    .await?;
    Ok(())
}

/// `sb_money.transfer_read.create`.
pub async fn create(ctx: &Ctx, input: &Value) -> Result<Value> {
    let party = party_of(ctx, input).await?;
    let amount = amount_in(input)?;
    let account = in_str(input, "account_ref")
        .ok_or_else(|| bad("account_ref", BAD, "give the account to be paid"))?;
    let date = in_date(ctx, input, "date").await?;
    // the request is kept in the chosen currency (`unit`, a code or id); absent = the base unit
    let unit = match crate::cash_accounts::unit_input(ctx, input).await? {
        Some(u) => Some(u),
        None => base_unit(ctx).await?,
    };
    let mut draft = st::rec(json!({
        "requester": st::id_of(&party)?.to_string(),
        "account_ref": account,
        "amount_minor": st::minor_json(amount),
        "date": date,
    }));
    for k in ["bank", "payee_name", "note"] {
        if let Some(v) = in_str(input, k) {
            draft.insert(k.into(), json!(v));
        }
    }
    if let Some(u) = unit {
        draft.insert("unit".into(), json!(u.to_string()));
    }
    let rec = records::create(ctx, &TRANSFER_REQUEST, draft)
        .await
        .map_err(map_store)?;
    Ok(json!({ "id": st::id_of(&rec)? }))
}

fn row(request: Uuid, payer: Uuid, kind: &str, amount: i128, date: &str) -> Record {
    st::rec(json!({
        "request": request.to_string(),
        "payer": payer.to_string(),
        "kind": kind,
        "amount_minor": st::minor_json(amount),
        "date": date,
    }))
}

/// `sb_money.transfer_read.assign`.
pub async fn assign(ctx: &Ctx, input: &Value) -> Result<Value> {
    let request = open_request(ctx, input).await?;
    let rid = st::id_of(&request)?;
    let party = party_of(ctx, input).await?;
    let pid = st::id_of(&party)?;
    if st::uuid_of(&request, "requester") == Some(pid) {
        return Err(bad(
            "party_id",
            "money.same_party",
            "the creditor cannot pay themselves",
        ));
    }
    let amount = amount_in(input)?;
    let date = in_date(ctx, input, "date").await?;
    let taken: i128 = shares(&rows_of(ctx, rid).await?)
        .values()
        .map(|s| s.assigned - s.cancelled)
        .sum();
    let free = st::minor_of(&request, "amount_minor") - taken;
    if amount > free {
        return Err(over(free));
    }
    let rec = records::create(
        ctx,
        &TRANSFER_ASSIGNMENT,
        row(rid, pid, "assign", amount, &date),
    )
    .await
    .map_err(map_store)?;
    Ok(json!({ "id": st::id_of(&rec)? }))
}

/// `sb_money.transfer_read.announce`: the only step that posts.
pub async fn announce(ctx: &Ctx, input: &Value) -> Result<Value> {
    if let Some(key) = ctx.idempotency_key.as_deref()
        && let Some(r) =
            st::find_one(ctx, APP, "transfer_assignment", json!({ "source_id": key })).await?
    {
        return Ok(json!({ "id": st::id_of(&r)? }));
    }
    let request = open_request(ctx, input).await?;
    let rid = st::id_of(&request)?;
    let party = party_of(ctx, input).await?;
    let pid = st::id_of(&party)?;
    let amount = amount_in(input)?;
    let date = in_date(ctx, input, "date").await?;
    let code = in_str(input, "tracking_code")
        .ok_or_else(|| bad("tracking_code", BAD, "give the bank tracking code"))?;
    let all = shares(&rows_of(ctx, rid).await?);
    let pending = all.get(&pid).copied().unwrap_or_default().pending();
    if amount > pending {
        return Err(over(pending));
    }
    let creditor = st::uuid_of(&request, "requester").ok_or_else(Error::internal)?;
    let creditor_rec = st::get(ctx, "party", "party", creditor).await?;
    let unit_id = match st::uuid_of(&request, "unit") {
        Some(u) => u,
        None => base_unit(ctx)
            .await?
            .ok_or_else(|| bad("amount", BAD, "the company has no base unit"))?,
    };
    let unit = Units::default().code(ctx, unit_id).await?;
    // the same control account a receipt or payment of this party would use
    let creditor_account = if st::str_of(&creditor_rec, "kind") == Some("customer") {
        keys::AR
    } else {
        keys::AP
    };
    let payer_account = if st::str_of(&party, "kind") == Some("supplier") {
        keys::AP
    } else {
        keys::AR
    };
    // a foreign deposit is worth its rate of the day in the books, never its own number
    let base = base_unit(ctx).await?;
    let worth = base_amount(ctx, input, unit_id, &unit, base, amount).await?;
    let mut draft = row(rid, pid, "announce", amount, &date);
    draft.insert("tracking_code".into(), json!(code));
    if let Some(key) = ctx.idempotency_key.as_deref() {
        draft.insert("source_id".into(), json!(key));
    }
    let rec = records::create(ctx, &TRANSFER_ASSIGNMENT, draft)
        .await
        .map_err(map_store)?;
    let id = st::id_of(&rec)?;
    // a payer who owes in another currency settles that debt with this transfer when the
    // announcement names the currency (`settle_unit` + rate or amount): the explicit conversion
    // line of D7, as on a voucher
    let settle = if base == Some(unit_id) {
        crate::exchange::settle_target(ctx, input, &date, &unit, amount, base).await?
    } else {
        None
    };
    let mut lines = vec![
        LineDraft::dr(AccountRef::key(creditor_account), &unit, amount)
            .with_base(worth)
            .party(creditor),
    ];
    match &settle {
        Some((su, sc, s)) => lines.extend(
            crate::exchange::settle_across(
                ctx,
                crate::exchange::Cross {
                    receipt: true,
                    party: pid,
                    counter: payer_account,
                    box_code: &unit,
                    amount,
                    value: amount,
                    s_unit: *su,
                    s_code: sc,
                    s: *s,
                    base_code: &unit,
                    value_date: None,
                },
            )
            .await?,
        ),
        None => lines.push(
            LineDraft::cr(AccountRef::key(payer_account), &unit, amount)
                .with_base(worth)
                .party(pid),
        ),
    }
    let draft = EntryDraft {
        date,
        memo: format!("transfer reading {code}"),
        source_kind: "money.transfer_assignment".into(),
        source_id: id.to_string(),
        purpose: "announce".into(),
        number: None,
        lines,
        ..Default::default()
    };
    let entry = match post(ctx, draft).await {
        Ok(e) => e,
        Err(e) => {
            discard(ctx, "transfer_assignment", &rec).await;
            return Err(e);
        }
    };
    records::modify(ctx, &TRANSFER_ASSIGNMENT, id, |_| {
        st::rec(json!({ "journal_entry": entry.id.to_string() }))
    })
    .await?;
    let paid: i128 = all.values().map(|s| s.announced).sum::<i128>() + amount;
    if paid >= st::minor_of(&request, "amount_minor") {
        set_request_state(ctx, rid, "closed").await?;
    }
    Ok(json!({ "id": id }))
}

/// `sb_money.transfer_read.cancel`: give a payer's unpaid part (all of it, or `amount_minor`)
/// back to the request.
pub async fn cancel(ctx: &Ctx, input: &Value) -> Result<Value> {
    let request = open_request(ctx, input).await?;
    let rid = st::id_of(&request)?;
    let pid = st::id_of(&party_of(ctx, input).await?)?;
    let date = in_date(ctx, input, "date").await?;
    let pending = shares(&rows_of(ctx, rid).await?)
        .get(&pid)
        .copied()
        .unwrap_or_default()
        .pending();
    if pending <= 0 {
        return Err(over(0));
    }
    // E20: a partial cancel gives back only the part asked for; no amount gives back all of it
    let give = match input.get("amount_minor").filter(|v| !v.is_null()) {
        Some(_) => amount_in(input)?,
        None => pending,
    };
    if give > pending {
        return Err(over(pending));
    }
    records::create(
        ctx,
        &TRANSFER_ASSIGNMENT,
        row(rid, pid, "cancel", give, &date),
    )
    .await
    .map_err(map_store)?;
    Ok(json!({ "ok": true }))
}

/// `sb_money.transfer_read.void`: reverse an announced deposit (`id` of the announcement), or
/// withdraw a request with nothing deposited (`id` of the request).
pub async fn void_entry(ctx: &Ctx, input: &Value) -> Result<Value> {
    sarbast_posting::limits::check_reversal(ctx).await?;
    let id = in_uuid(input, "id").ok_or_else(|| bad("id", BAD, "choose what to void"))?;
    let date = in_date(ctx, input, "date").await?;
    match records::get(ctx, &TRANSFER_ASSIGNMENT, id).await {
        Ok(r) => {
            if st::str_of(&r, "kind") != Some("announce") || st::str_of(&r, "state") == Some("void")
            {
                return Err(bad("id", BAD, "only a deposit can be voided"));
            }
            if let Some(e) = st::uuid_of(&r, "journal_entry") {
                let memo = sarbast_posting::strict::void_memo("deposit", None, input);
                reverse(ctx, e, &date, Some(&memo)).await?;
            }
            records::modify(ctx, &TRANSFER_ASSIGNMENT, id, |_| {
                st::rec(json!({ "state": "void" }))
            })
            .await?;
            let rid = st::uuid_of(&r, "request").ok_or_else(Error::internal)?;
            set_request_state(ctx, rid, "open").await?;
        }
        Err(e) if is_code(&e, Code::NotFound) => {
            records::get(ctx, &TRANSFER_REQUEST, id).await?;
            if shares(&rows_of(ctx, id).await?)
                .values()
                .any(|s| s.announced > 0)
            {
                return Err(Code::BadTransition.with(
                    "void its deposits first",
                    &[("from", "paid".into()), ("to", "void".into())],
                ));
            }
            set_request_state(ctx, id, "void").await?;
        }
        Err(e) => return Err(e),
    }
    Ok(json!({ "ok": true }))
}

/// `sb_money.transfer_read.correct` (E23, bank error): a deposit went to the wrong payer's
/// account. In one unit: the wrong deposit is voided by a reversing entry, the wrong payer's
/// share is given back, and the right payer takes the amount and announces it again.
pub async fn correct(ctx: &Ctx, input: &Value) -> Result<Value> {
    if let Some(key) = ctx.idempotency_key.as_deref()
        && let Some(r) =
            st::find_one(ctx, APP, "transfer_assignment", json!({ "source_id": key })).await?
    {
        return Ok(json!({ "id": st::id_of(&r)? }));
    }
    sotun_engine::unit(ctx, correct_in_unit(ctx, input)).await
}

async fn correct_in_unit(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = in_uuid(input, "id").ok_or_else(|| bad("id", BAD, "choose the deposit to correct"))?;
    let date = in_date(ctx, input, "date").await?;
    let wrong = records::get(ctx, &TRANSFER_ASSIGNMENT, id).await?;
    if st::str_of(&wrong, "kind") != Some("announce") || st::str_of(&wrong, "state") == Some("void")
    {
        return Err(bad("id", BAD, "only a deposit can be corrected"));
    }
    let request = st::uuid_of(&wrong, "request").ok_or_else(Error::internal)?;
    let old_payer = st::uuid_of(&wrong, "payer").ok_or_else(Error::internal)?;
    let new_payer = party_of(ctx, input).await?;
    let new_id = st::id_of(&new_payer)?;
    let amount = amount_in(input)?;
    let base = |extra: Value| {
        let mut v = json!({ "request_id": request.to_string(), "date": date });
        if let (Some(o), Some(e)) = (v.as_object_mut(), extra.as_object()) {
            o.extend(e.clone());
        }
        v
    };
    // a missing rate must stop the correction before the wrong deposit is voided
    let company_base = base_unit(ctx).await?;
    let open = st::get(ctx, APP, "transfer_request", request).await?;
    if let Some(u) = st::uuid_of(&open, "unit") {
        let code = Units::default().code(ctx, u).await?;
        base_amount(
            ctx,
            &json!({ "date": date }),
            u,
            &code,
            company_base,
            amount,
        )
        .await?;
    }
    void_entry(ctx, &json!({ "id": id.to_string(), "date": date })).await?;
    // the wrong payer's share goes back to the request (nothing left to cancel is fine)
    if new_id != old_payer {
        let pending = shares(&rows_of(ctx, request).await?)
            .get(&old_payer)
            .copied()
            .unwrap_or_default()
            .pending();
        if pending > 0 {
            cancel(ctx, &base(json!({ "party_id": old_payer.to_string() }))).await?;
        }
    }
    let pending = shares(&rows_of(ctx, request).await?)
        .get(&new_id)
        .copied()
        .unwrap_or_default()
        .pending();
    if pending < amount {
        assign(
            ctx,
            &base(json!({
                "party_id": new_id.to_string(),
                "amount_minor": st::minor_json(amount - pending),
            })),
        )
        .await?;
    }
    announce(
        ctx,
        &base(json!({
            "party_id": new_id.to_string(),
            "amount_minor": st::minor_json(amount),
            "tracking_code": in_str(input, "tracking_code").unwrap_or(""),
        })),
    )
    .await
}

/// `sb_money.transfer_read.list`: requests, newest first, with each payer's share and deposits.
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let requests = st::list_all(ctx, APP, "transfer_request", None, &["-date"]).await?;
    let rows = st::list_all(ctx, APP, "transfer_assignment", None, &["date"]).await?;
    let pids: Vec<Uuid> = requests
        .iter()
        .filter_map(|r| st::uuid_of(r, "requester"))
        .chain(rows.iter().filter_map(|r| st::uuid_of(r, "payer")))
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let names = party_names(ctx, &pids).await?;
    let name = |p: Option<Uuid>| p.and_then(|p| names.get(&p)).cloned().unwrap_or_default();
    let mut units = Units::default();
    let mut out = Vec::new();
    for r in &requests {
        let id = st::id_of(r)?;
        let unit = match st::uuid_of(r, "unit") {
            Some(u) => units.code(ctx, u).await?,
            None => String::new(),
        };
        let mine: Vec<Record> = rows
            .iter()
            .filter(|a| st::uuid_of(a, "request") == Some(id))
            .cloned()
            .collect();
        let by_payer = shares(&mine);
        let total = st::minor_of(r, "amount_minor");
        let announced: i128 = by_payer.values().map(|s| s.announced).sum();
        let taken: i128 = by_payer.values().map(|s| s.assigned - s.cancelled).sum();
        let mut payers: Vec<(String, Value)> = by_payer
            .iter()
            .map(|(p, s)| {
                let n = name(Some(*p));
                let v = json!({
                    "party_id": p,
                    "party_name": n,
                    "assigned": money(&unit, s.assigned),
                    "announced": money(&unit, s.announced),
                    "pending": money(&unit, s.pending()),
                });
                (n, v)
            })
            .collect();
        payers.sort_by(|a, b| a.0.cmp(&b.0));
        let mut deposits = Vec::new();
        for a in mine
            .iter()
            .filter(|a| st::str_of(a, "kind") == Some("announce"))
        {
            deposits.push(json!({
                "id": st::id_of(a)?,
                "party_name": name(st::uuid_of(a, "payer")),
                "amount": money(&unit, st::minor_of(a, "amount_minor")),
                "date": st::str_of(a, "date").unwrap_or(""),
                "tracking_code": st::str_of(a, "tracking_code").unwrap_or(""),
                "status": st::str_of(a, "state").unwrap_or("posted"),
            }));
        }
        out.push(json!({
            "id": id,
            "party_id": st::uuid_of(r, "requester"),
            "party_name": name(st::uuid_of(r, "requester")),
            "account_ref": st::str_of(r, "account_ref").unwrap_or(""),
            "bank": st::str_of(r, "bank").unwrap_or(""),
            "payee_name": st::str_of(r, "payee_name").unwrap_or(""),
            "date": st::str_of(r, "date").unwrap_or(""),
            "status": st::str_of(r, "state").unwrap_or("open"),
            "amount": money(&unit, total),
            "announced": money(&unit, announced),
            "unassigned": money(&unit, total - taken),
            "payers": payers.into_iter().map(|p| p.1).collect::<Vec<_>>(),
            "deposits": deposits,
        }));
    }
    Ok(Value::Array(out))
}
