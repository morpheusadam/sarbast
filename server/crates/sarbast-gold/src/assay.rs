//! Conditional gold (طلای شرطی): metal taken from a party at a claimed purity until the assay lab
//! reports the real one. Receiving posts the claimed fine weight; the result posts only the
//! difference (purity and melt loss), so the party ends up with the assayed fine weight.

use sarbast_posting::posting::reverse;
use sarbast_posting::{AccountRef, EntryDraft, LineDraft, modules, post, records, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::{
    APP, ASSAY, Purity, XAU, discard, ensure_books, field_err, grams, in_date, in_str, in_uuid,
    mg_of, party, party_names, purity, replay, today,
};

/// A purity typed per mille ("741.2") as parts of `basis`.
pub(crate) fn purity_bp(v: &Value, k: &str, basis: i128) -> Result<i64> {
    use rust_decimal::prelude::ToPrimitive;
    crate::common::dec_of(v.get(k))
        .and_then(crate::convert::bp_of_per_mille)
        .and_then(|bp| bp.to_i64())
        .filter(|bp| *bp > 0 && i128::from(*bp) <= basis)
        .ok_or_else(|| field_err(k, "gold.assay.purity", "the purity is out of range"))
}

fn per_mille(bp: i64) -> String {
    format!("{}.{}", bp / 10, bp % 10)
}

fn fine_at(weight: i128, bp: i64, basis: i128) -> i128 {
    crate::convert::fine_of(weight, i128::from(bp), basis)
}

/// Lines that move `fine` mg from the party into our stock (negative moves it back).
/// Without a party (a packet taken in for the lab, no one owed) the other side is the gold
/// opening/in-transit equity account, so no party balance is left to clear.
fn lines(fine: i128, pid: Option<Uuid>) -> Vec<LineDraft> {
    let stock = AccountRef::key("gold_stock");
    let owed = |l: LineDraft| match pid {
        Some(p) => l.party(p),
        None => l,
    };
    let key = if pid.is_some() {
        "gold_party"
    } else {
        "gold_opening"
    };
    if fine > 0 {
        vec![
            LineDraft::dr(stock, XAU, fine).with_base(0),
            owed(LineDraft::cr(AccountRef::key(key), XAU, fine).with_base(0)),
        ]
    } else {
        vec![
            owed(LineDraft::dr(AccountRef::key(key), XAU, -fine).with_base(0)),
            LineDraft::cr(stock, XAU, -fine).with_base(0),
        ]
    }
}

fn draft(id: Uuid, number: &str, date: &str, purpose: &str, lines: Vec<LineDraft>) -> EntryDraft {
    EntryDraft {
        date: date.to_string(),
        memo: format!("Conditional gold {number}"),
        source_kind: "gold.assay".into(),
        source_id: id.to_string(),
        purpose: purpose.into(),
        number: Some(number.to_string()),
        lines,
        ..Default::default()
    }
}

/// `gold.assay.receive`: take conditional gold from a party; `{id, number}`.
pub async fn receive(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    if let Some(r) = replay_any(ctx).await? {
        return Ok(
            json!({ "id": st::id_of(&r)?, "number": st::str_of(&r, "number").unwrap_or("") }),
        );
    }
    // the party is optional: a lab packet with no one owed takes the opening account
    let pid = match in_uuid(input, "party_id") {
        Some(id) => Some(st::id_of(
            &party(ctx, Some(id), "party_id", "gold.assay.party_required").await?,
        )?),
        None => None,
    };
    let weight = mg_of(input.get("weight"))
        .filter(|w| *w > 0)
        .ok_or_else(|| {
            field_err(
                "weight",
                "gold.assay.weight_positive",
                "the weight must be above zero",
            )
        })?;
    let pur: Purity = purity(ctx).await?;
    let bp = purity_bp(input, "claimed", pur.basis)?;
    let fine = fine_at(weight, bp, pur.basis);
    if fine <= 0 {
        return Err(field_err(
            "weight",
            "gold.assay.weight_positive",
            "the weight is too small",
        ));
    }
    let lab = resolve_lab(ctx, input).await?;
    let date = in_date(ctx, input, "date").await?;
    ensure_books(ctx).await?;

    let mut rec = json!({
        "date": date,
        "party": pid.map(|p| p.to_string()),
        "lab": lab,
        "weight_mg": st::minor_json(weight),
        "claimed_bp": bp,
        "claimed_fine_mg": st::minor_json(fine),
        "lab_ref": in_str(input, "lab_ref"),
        "note": in_str(input, "note"),
        "state": "draft",
    });
    if let Some(k) = ctx.idempotency_key.as_deref() {
        rec["idem_key"] = json!(k);
    }
    crate::formula::stamp(&mut rec);
    let made = records::create(ctx, &ASSAY, st::rec(rec))
        .await
        .map_err(sarbast_posting::errors::map_store)?;
    let id = st::id_of(&made)?;
    let posted: Result<(String, Uuid)> = async {
        let number = crate::common::next_number(ctx, "gold_assay", "journal").await?;
        let entry = post(ctx, draft(id, &number, &date, "receive", lines(fine, pid))).await?;
        Ok((number, entry.id))
    }
    .await;
    let (number, entry) = match posted {
        Ok(p) => p,
        Err(e) => {
            discard(ctx, "assay", &made).await;
            return Err(e);
        }
    };
    records::update(
        ctx,
        &ASSAY,
        id,
        st::version_of(&made),
        st::rec(json!({ "number": number, "state": "posted", "journal_entry": entry.to_string() })),
    )
    .await
    .map_err(sarbast_posting::errors::map_store)?;
    Ok(json!({ "id": id, "number": number }))
}

/// The record a repeated `receive` call already made, graded or not.
async fn replay_any(ctx: &Ctx) -> Result<Option<sotun_store::Record>> {
    if let Some(r) = replay(ctx, "assay").await? {
        return Ok(Some(r));
    }
    let Some(key) = ctx.idempotency_key.as_deref() else {
        return Ok(None);
    };
    st::find_one(
        ctx,
        APP,
        "assay",
        json!({ "idem_key": key, "state": "assayed" }),
    )
    .await
}

/// `gold.assay.result`: record the lab's purity (and the weight after melting) and post the
/// difference against the claimed fine weight.
pub async fn result(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which gold"))?;
    let rec = st::get(ctx, APP, "assay", id).await?;
    if st::str_of(&rec, "state") != Some("posted") {
        return Err(field_err(
            "id",
            "gold.assay.not_waiting",
            "this gold is not waiting for a result",
        ));
    }
    let pur = purity(ctx).await?;
    let bp = purity_bp(input, "purity", pur.basis)?;
    let sent = st::minor_of(&rec, "weight_mg");
    let after = match input.get("weight_after").filter(|v| !v.is_null()) {
        Some(v) => mg_of(Some(v))
            .filter(|w| *w > 0 && *w <= sent)
            .ok_or_else(|| {
                field_err(
                    "weight_after",
                    "gold.assay.weight_after",
                    "the weight after melting cannot exceed the weight received",
                )
            })?,
        None => sent,
    };
    let fine = fine_at(after, bp, pur.basis);
    let diff = fine - st::minor_of(&rec, "claimed_fine_mg");
    let date = in_date(ctx, input, "date").await?;
    let pid = st::uuid_of(&rec, "party");
    let number = st::str_of(&rec, "number").unwrap_or("").to_string();

    let mut done = json!({
        "state": "assayed",
        "result_bp": bp,
        "weight_after_mg": st::minor_json(after),
        "fine_mg": st::minor_json(fine),
        "result_date": date,
    });
    if let Some(r) = in_str(input, "lab_ref") {
        done["lab_ref"] = json!(r);
    }
    // E26: the lab's fee, paid from a box or bank account, is an expense of this assay
    let fee = match input.get("fee_minor").filter(|v| !v.is_null()) {
        Some(_) => Some(
            crate::common::in_minor(input, "fee_minor")
                .filter(|f| *f > 0)
                .ok_or_else(|| {
                    field_err("fee_minor", "gold.assay.fee", "the fee must be above zero")
                })?,
        ),
        None => None,
    };
    if fee.is_some() && in_uuid(input, "fee_account_id").is_none() {
        return Err(field_err(
            "fee_account_id",
            "gold.assay.fee_account",
            "choose the box or bank that pays the lab fee",
        ));
    }
    if diff != 0 {
        let entry = post(ctx, draft(id, &number, &date, "result", lines(diff, pid))).await?;
        done["result_entry"] = json!(entry.id.to_string());
    }
    if let Some(fee) = fee {
        let paid = sarbast_money::expense::save(
            ctx,
            &json!({
                "kind": "expense",
                "reason": format!("Assay lab fee {number}"),
                "account_id": in_str(input, "fee_account_id"),
                "amount_minor": fee.to_string(),
                "date": date,
            }),
        )
        .await?;
        done["fee_minor"] = json!(st::minor_json(fee));
        done["fee_entry"] = paid["id"].clone();
    }
    let lab_ref = in_str(input, "lab_ref").or_else(|| st::str_of(&rec, "lab_ref"));
    records::update(ctx, &ASSAY, id, st::version_of(&rec), st::rec(done))
        .await
        .map_err(sarbast_posting::errors::map_store)?;
    // one lab result for the whole batch: same lab, same lab reference, still waiting
    let mut applied = 0;
    if let Some(lab_ref) =
        lab_ref.filter(|_| input.get("apply_similar").and_then(Value::as_bool) == Some(true))
    {
        let waiting = st::list_all(ctx, APP, "assay", None, &["date", "number"]).await?;
        for o in waiting.iter().filter(|o| {
            st::str_of(o, "state") == Some("posted")
                && st::uuid_of(o, "lab") == st::uuid_of(&rec, "lab")
                && st::str_of(o, "lab_ref") == Some(lab_ref)
        }) {
            let one = json!({ "id": st::id_of(o)?, "purity": input["purity"], "date": date });
            Box::pin(result(ctx, &one)).await?;
            applied += 1;
        }
    }
    Ok(json!({ "ok": true, "applied": applied }))
}

/// `gold.assay.void`: reverse the entries (today) and mark the record void.
pub async fn void(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which gold"))?;
    let rec = st::get(ctx, APP, "assay", id).await?;
    if st::str_of(&rec, "state") == Some("void") {
        return Ok(json!({ "ok": true }));
    }
    let memo = format!(
        "Void conditional gold {}",
        st::str_of(&rec, "number").unwrap_or("")
    );
    for field in ["fee_entry", "result_entry", "journal_entry"] {
        if let Some(entry) = st::uuid_of(&rec, field) {
            reverse(ctx, entry, &today(ctx).await?, Some(&memo)).await?;
        }
    }
    records::update(
        ctx,
        &ASSAY,
        id,
        st::version_of(&rec),
        st::rec(json!({ "state": "void" })),
    )
    .await
    .map_err(sarbast_posting::errors::map_store)?;
    Ok(json!({ "ok": true }))
}

/// `gold.assay.list`: the latest records with party and lab names; weights in grams, purity per
/// mille, `loss` is the melt loss and `change` the fine difference after grading.
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let recs = st::list_all(ctx, APP, "assay", None, &["-date", "-number"]).await?;
    let ids: Vec<Uuid> = recs
        .iter()
        .filter_map(|r| st::uuid_of(r, "party"))
        .collect();
    let names = party_names(ctx, &ids).await?;
    let labs: std::collections::HashMap<Uuid, String> =
        st::list_all(ctx, APP, "assay_lab", None, &["name"])
            .await?
            .iter()
            .filter_map(|r| Some((st::id_of(r).ok()?, st::str_of(r, "name")?.to_string())))
            .collect();
    let mut out = Vec::new();
    for r in recs
        .iter()
        .filter(|r| st::str_of(r, "state") != Some("draft"))
        .take(200)
    {
        let graded = st::int_of(r, "result_bp");
        let weight = st::minor_of(r, "weight_mg");
        out.push(json!({
            "id": st::id_of(r)?,
            "number": st::str_of(r, "number").unwrap_or(""),
            "date": st::str_of(r, "date").unwrap_or(""),
            "party": st::uuid_of(r, "party").and_then(|p| names.get(&p)),
            "lab": st::uuid_of(r, "lab").and_then(|l| labs.get(&l)),
            "lab_ref": st::str_of(r, "lab_ref"),
            "fee_minor": Some(st::minor_of(r, "fee_minor"))
                .filter(|f| *f > 0)
                .map(|f| f.to_string()),
            "state": st::str_of(r, "state"),
            "weight": grams(weight),
            "claimed": per_mille(st::int_of(r, "claimed_bp").unwrap_or(0)),
            "claimed_fine": grams(st::minor_of(r, "claimed_fine_mg")),
            "purity": graded.map(per_mille),
            "fine": graded.map(|_| grams(st::minor_of(r, "fine_mg"))),
            "loss": graded.map(|_| grams(weight - st::minor_of(r, "weight_after_mg"))),
            "change": graded.map(|_| {
                grams(st::minor_of(r, "fine_mg") - st::minor_of(r, "claimed_fine_mg"))
            }),
        }));
    }
    Ok(Value::Array(out))
}

/// The lab record an input names: `lab_id` (older labs), or `lab_party_id`, a party carrying the
/// `lab` tag, whose lab record is created on first use (exam row 91).
pub(crate) async fn resolve_lab(ctx: &Ctx, input: &Value) -> Result<Option<Uuid>> {
    if let Some(id) = in_uuid(input, "lab_id") {
        return Ok(Some(st::id_of(&st::get(ctx, APP, "assay_lab", id).await?)?));
    }
    let Some(pid) = in_uuid(input, "lab_party_id") else {
        return Ok(None);
    };
    let p = st::get(ctx, "party", "party", pid).await?;
    let tagged = st::str_of(&p, "roles")
        .unwrap_or("")
        .split(',')
        .any(|t| t == "lab");
    if !tagged {
        return Err(field_err(
            "lab_party_id",
            "gold.lab.not_a_lab",
            "the party is not tagged as a lab",
        ));
    }
    let existing = st::list_all(
        ctx,
        APP,
        "assay_lab",
        Some(json!({ "party": { "eq": pid } })),
        &["name"],
    )
    .await?;
    if let Some(r) = existing.first() {
        return Ok(Some(st::id_of(r)?));
    }
    let rec = st::rec(json!({
        "name": st::str_of(&p, "name").unwrap_or(""),
        "phone": st::str_of(&p, "phone"),
        "party": pid,
    }));
    Ok(Some(st::id_of(
        &st::create(ctx, APP, "assay_lab", &rec, &[]).await?,
    )?))
}

/// `gold.lab.list`: the assay labs.
pub async fn labs(ctx: &Ctx) -> Result<Value> {
    let recs = st::list_all(ctx, APP, "assay_lab", None, &["name"]).await?;
    let mut out = Vec::new();
    for r in &recs {
        out.push(json!({
            "id": st::id_of(r)?,
            "name": st::str_of(r, "name").unwrap_or(""),
            "phone": st::str_of(r, "phone"),
            "address": st::str_of(r, "address"),
            "party_id": st::uuid_of(r, "party"),
        }));
    }
    Ok(Value::Array(out))
}

/// `gold.lab.save`: add a lab, or change the one named by `id`.
pub async fn lab_save(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let name = in_str(input, "name")
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .ok_or_else(|| field_err("name", "required", "the lab needs a name"))?;
    let rec = st::rec(json!({
        "name": name,
        "phone": in_str(input, "phone"),
        "address": in_str(input, "address"),
    }));
    let id = match in_uuid(input, "id") {
        Some(id) => {
            let old = st::get(ctx, APP, "assay_lab", id).await?;
            st::update(ctx, APP, "assay_lab", id, st::version_of(&old), &rec, &[]).await?;
            id
        }
        None => st::id_of(&st::create(ctx, APP, "assay_lab", &rec, &[]).await?)?,
    };
    Ok(json!({ "id": id }))
}
