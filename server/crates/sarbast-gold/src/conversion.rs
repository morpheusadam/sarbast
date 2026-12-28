//! Conversion account (تبدیلات): metal sent to be turned into other metal (coins or scrap to a
//! melt, samples to a lab). Each lab has a melt and a sample account; both must end at zero, and
//! what does not come back is written off to the weight difference account (PAR-13).

use sarbast_posting::posting::reverse;
use sarbast_posting::{AccountRef, EntryDraft, LineDraft, modules, post, records, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::assay::purity_bp;
use crate::common::{
    APP, CONVERSION, XAU, discard, ensure_books, field_err, grams, in_date, in_minor, in_str,
    in_uuid, mg_of, purity, replay, today,
};

/// Fine milligrams still out: sent, less returned, less written off.
fn balance(recs: &[sotun_store::Record], lab: Option<Uuid>, account: &str) -> i128 {
    recs.iter()
        .filter(|r| st::str_of(r, "state") == Some("posted"))
        .filter(|r| st::uuid_of(r, "lab") == lab && st::str_of(r, "account") == Some(account))
        .map(|r| {
            let fine = st::minor_of(r, "fine_mg");
            match st::str_of(r, "kind") {
                Some("out") => fine,
                _ => -fine,
            }
        })
        .sum()
}

/// What the paper says beyond the metal that moves: the kind of conversion, the item, the packet,
/// the metal it should become and the fee agreed. Kept on the document, not posted.
async fn details(ctx: &Ctx, input: &Value) -> Result<Vec<(&'static str, Value)>> {
    let mut out = Vec::new();
    for k in [
        "doc_type",
        "item_name",
        "qty",
        "packet_no",
        "to_name",
        "to_qty",
    ] {
        if let Some(v) = in_str(input, k) {
            out.push((k, json!(v)));
        }
    }
    if in_str(input, "to_weight").is_some() {
        let w = mg_of(input.get("to_weight"))
            .filter(|w| *w >= 0)
            .ok_or_else(|| field_err("to_weight", "validation", "bad weight"))?;
        out.push(("to_weight_mg", json!(st::minor_json(w))));
    }
    if in_str(input, "to_purity").is_some() {
        let bp = purity_bp(input, "to_purity", purity(ctx).await?.basis)?;
        out.push(("to_purity_bp", json!(bp.to_string())));
    }
    let fee = in_minor(input, "fee_minor")
        .filter(|f| *f >= 0)
        .ok_or_else(|| field_err("fee_minor", "validation", "bad amount"))?;
    if fee > 0 {
        out.push(("fee_minor", json!(st::minor_json(fee))));
    }
    Ok(out)
}

/// `gold.conversion.post {kind, account, lab_id?, weight?, purity?, date?, note?, doc_number?, ..}`; `{id, number}`.
/// `out` and `in` need a weight and a purity; `close` writes off whatever the account still holds.
pub async fn move_metal(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    if let Some(r) = replay(ctx, "conversion").await? {
        return Ok(
            json!({ "id": st::id_of(&r)?, "number": st::str_of(&r, "number").unwrap_or("") }),
        );
    }
    let kind = in_str(input, "kind").unwrap_or("");
    if !matches!(kind, "out" | "in" | "close") {
        return Err(field_err("kind", "validation", "unknown kind"));
    }
    let account = in_str(input, "account").unwrap_or("melt");
    if !matches!(account, "melt" | "sample") {
        return Err(field_err("account", "validation", "unknown account"));
    }
    let lab = crate::assay::resolve_lab(ctx, input).await?;
    let date = in_date(ctx, input, "date").await?;
    // `fine` is the record value: positive out/in; for a close, the signed rest it writes off.
    let (weight, bp, fine) = if kind == "close" {
        let all = st::list_all(ctx, APP, "conversion", None, &["date"]).await?;
        let rest = balance(&all, lab, account);
        if rest == 0 {
            return Err(field_err(
                "account",
                "gold.conversion.already_zero",
                "the account is already at zero",
            ));
        }
        if in_str(input, "note").is_none() {
            return Err(field_err(
                "note",
                "gold.conversion.note_required",
                "closing a balance needs a description",
            ));
        }
        (0, 0, rest)
    } else {
        let weight = mg_of(input.get("weight"))
            .filter(|w| *w > 0)
            .ok_or_else(|| {
                field_err(
                    "weight",
                    "gold.conversion.weight_positive",
                    "the weight must be above zero",
                )
            })?;
        let pur = purity(ctx).await?;
        let bp = purity_bp(input, "purity", pur.basis)?;
        let fine = crate::convert::fine_of(weight, i128::from(bp), pur.basis);
        if fine <= 0 {
            return Err(field_err(
                "weight",
                "gold.conversion.weight_positive",
                "the weight is too small",
            ));
        }
        (weight, bp, fine)
    };
    let typed = in_str(input, "doc_number");
    if let Some(n) = typed {
        if n.chars().count() > 6 {
            return Err(field_err(
                "doc_number",
                "gold.error.conversion.number_long",
                "at most six characters",
            ));
        }
        if st::find_one(ctx, APP, "conversion", json!({ "number": n }))
            .await?
            .is_some()
        {
            return Err(field_err(
                "doc_number",
                "gold.error.conversion.number_taken",
                "another document has this number",
            ));
        }
    }
    let extra = details(ctx, input).await?;
    ensure_books(ctx).await?;

    let mut rec = json!({
        "date": date,
        "lab": lab,
        "account": account,
        "kind": kind,
        "weight_mg": st::minor_json(weight),
        "purity_bp": bp.to_string(),
        "fine_mg": st::minor_json(fine),
        "note": in_str(input, "note"),
        "state": "draft",
    });
    for (k, v) in extra {
        rec[k] = v;
    }
    if let Some(k) = ctx.idempotency_key.as_deref() {
        rec["idem_key"] = json!(k);
    }
    if kind == "out" {
        let out = [LineDraft::cr(
            AccountRef::key("gold_stock"),
            XAU,
            fine.abs(),
        )];
        crate::common::check_stock_out(ctx, "weight", &out).await?;
    }
    crate::formula::stamp(&mut rec);
    let made = records::create(ctx, &CONVERSION, st::rec(rec))
        .await
        .map_err(sarbast_posting::errors::map_store)?;
    let id = st::id_of(&made)?;

    let (conv, stock, diff) = (
        AccountRef::key("gold_conversion"),
        AccountRef::key("gold_stock"),
        AccountRef::key("gold_weight_diff"),
    );
    // Debit and credit sides of the posting.
    let (dr, cr) = match kind {
        "out" => (conv, stock),
        "in" => (stock, conv),
        _ if fine > 0 => (diff, conv),
        _ => (conv, diff),
    };
    let amount = fine.abs();
    let posted: Result<(String, Uuid)> = async {
        let number = match typed {
            Some(n) => n.to_string(),
            None => crate::common::next_number(ctx, "gold_conversion", "journal").await?,
        };
        let entry = post(
            ctx,
            EntryDraft {
                date: date.clone(),
                memo: match in_str(input, "note") {
                    Some(n) => format!("Gold conversion {number}: {n}"),
                    None => format!("Gold conversion {number}"),
                },
                source_kind: "gold.conversion".into(),
                source_id: id.to_string(),
                purpose: kind.into(),
                number: Some(number.clone()),
                lines: vec![
                    LineDraft::dr(dr, XAU, amount).with_base(0),
                    LineDraft::cr(cr, XAU, amount).with_base(0),
                ],
                ..Default::default()
            },
        )
        .await?;
        Ok((number, entry.id))
    }
    .await;
    let (number, entry) = match posted {
        Ok(p) => p,
        Err(e) => {
            discard(ctx, "conversion", &made).await;
            return Err(e);
        }
    };
    records::update(
        ctx,
        &CONVERSION,
        id,
        st::version_of(&made),
        st::rec(json!({ "number": number, "state": "posted", "journal_entry": entry.to_string() })),
    )
    .await
    .map_err(sarbast_posting::errors::map_store)?;
    Ok(json!({ "id": id, "number": number }))
}

/// `gold.conversion.void {id}`: reverse the entry (today) and mark the line void.
pub async fn void(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which line"))?;
    let rec = st::get(ctx, APP, "conversion", id).await?;
    if st::str_of(&rec, "state") == Some("void") {
        return Ok(json!({ "ok": true }));
    }
    if let Some(entry) = st::uuid_of(&rec, "journal_entry") {
        let mut memo = format!(
            "Void gold conversion {}",
            st::str_of(&rec, "number").unwrap_or("")
        );
        if let Some(reason) = input
            .get("reason")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            memo = format!("{memo}: {reason}");
        }
        reverse(ctx, entry, &today(ctx).await?, Some(&memo)).await?;
    }
    records::update(
        ctx,
        &CONVERSION,
        id,
        st::version_of(&rec),
        st::rec(json!({ "state": "void" })),
    )
    .await
    .map_err(sarbast_posting::errors::map_store)?;
    Ok(json!({ "ok": true }))
}

/// `gold.conversion.list`: `balances` per lab and account (fine grams still out; zero means
/// cleared) and the latest `lines`.
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let recs = st::list_all(ctx, APP, "conversion", None, &["-date", "-number"]).await?;
    let labs: std::collections::HashMap<Uuid, String> =
        st::list_all(ctx, APP, "assay_lab", None, &["name"])
            .await?
            .iter()
            .filter_map(|r| Some((st::id_of(r).ok()?, st::str_of(r, "name")?.to_string())))
            .collect();
    let mut keys: Vec<(Option<Uuid>, &str)> = Vec::new();
    for r in recs
        .iter()
        .filter(|r| st::str_of(r, "state") == Some("posted"))
    {
        let key = (
            st::uuid_of(r, "lab"),
            st::str_of(r, "account").unwrap_or("melt"),
        );
        if !keys.contains(&key) {
            keys.push(key);
        }
    }
    let balances: Vec<Value> = keys
        .iter()
        .map(|(lab, account)| {
            json!({
                "lab_id": lab,
                "lab": lab.and_then(|l| labs.get(&l)),
                "account": account,
                "balance": grams(balance(&recs, *lab, account)),
            })
        })
        .collect();
    let mut lines = Vec::new();
    for r in recs
        .iter()
        .filter(|r| st::str_of(r, "state") != Some("draft"))
        .take(200)
    {
        let bp = st::minor_of(r, "purity_bp");
        let to_bp = st::minor_of(r, "to_purity_bp");
        let positive = |k: &str| Some(st::minor_of(r, k)).filter(|v| *v > 0);
        lines.push(json!({
            "id": st::id_of(r)?,
            "number": st::str_of(r, "number").unwrap_or(""),
            "date": st::str_of(r, "date").unwrap_or("").chars().take(10).collect::<String>(),
            "lab": st::uuid_of(r, "lab").and_then(|l| labs.get(&l)),
            "account": st::str_of(r, "account").unwrap_or("melt"),
            "kind": st::str_of(r, "kind").unwrap_or("out"),
            "weight": grams(st::minor_of(r, "weight_mg")),
            "purity": (bp > 0).then(|| format!("{}.{}", bp / 10, bp % 10)),
            "fine": grams(st::minor_of(r, "fine_mg")),
            "note": st::str_of(r, "note"),
            "void": st::str_of(r, "state") == Some("void"),
            "doc_type": st::str_of(r, "doc_type"),
            "item_name": st::str_of(r, "item_name"),
            "qty": st::str_of(r, "qty"),
            "packet_no": st::str_of(r, "packet_no"),
            "to_weight": positive("to_weight_mg").map(grams),
            "to_purity": (to_bp > 0).then(|| format!("{}.{}", to_bp / 10, to_bp % 10)),
            "to_name": st::str_of(r, "to_name"),
            "to_qty": st::str_of(r, "to_qty"),
            "fee_minor": positive("fee_minor").map(|f| f.to_string()),
        }));
    }
    Ok(json!({ "balances": balances, "lines": lines }))
}
