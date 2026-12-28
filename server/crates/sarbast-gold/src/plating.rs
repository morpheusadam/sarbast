//! Plating (آبکاری): a list of plating kinds with their charges, and documents that bill a
//! customer for plating or record what the plater is owed. Money only; no metal moves.

use std::collections::HashMap;

use sarbast_posting::posting::reverse;
use sarbast_posting::{AccountRef, LineDraft, modules, records, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::{
    APP, PLATING_MOVE, base_code, ensure_books, field_err, grams, in_date, in_minor, in_str,
    in_uuid, mg_of, money, party, party_names, post_doc, replay, today,
};

/// `gold.plating.save {id?, name, basis, price_minor, cost_minor, hidden?}`; `{id}`.
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let name = in_str(input, "name")
        .ok_or_else(|| field_err("name", "required", "the plating needs a name"))?;
    let basis = in_str(input, "basis").unwrap_or("piece");
    if !matches!(basis, "piece" | "gram") {
        return Err(field_err("basis", "validation", "unknown basis"));
    }
    let price = |k: &str| match input.get(k) {
        None | Some(Value::Null) => Ok(0),
        _ => in_minor(input, k)
            .filter(|p| *p >= 0)
            .ok_or_else(|| field_err(k, "validation", "bad amount")),
    };
    let rec = json!({
        "name": name,
        "basis": basis,
        "price_minor": st::minor_json(price("price_minor")?),
        "cost_minor": st::minor_json(price("cost_minor")?),
        "hidden": input.get("hidden").and_then(Value::as_bool).unwrap_or(false),
    });
    let id = match in_uuid(input, "id") {
        Some(id) => {
            let old = st::get(ctx, APP, "plating", id).await?;
            st::update(
                ctx,
                APP,
                "plating",
                id,
                st::version_of(&old),
                &st::rec(rec),
                &[],
            )
            .await?;
            id
        }
        None => st::id_of(&st::create(ctx, APP, "plating", &st::rec(rec), &[]).await?)?,
    };
    Ok(json!({ "id": id }))
}

/// `gold.plating.list`: the plating kinds and their charges.
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let base = base_code(ctx).await?;
    let recs = st::list_all(ctx, APP, "plating", None, &["name"]).await?;
    let mut out = Vec::with_capacity(recs.len());
    for r in &recs {
        out.push(json!({
            "id": st::id_of(r)?,
            "name": st::str_of(r, "name").unwrap_or(""),
            "basis": st::str_of(r, "basis").unwrap_or("piece"),
            "price": money(&base, st::minor_of(r, "price_minor")),
            "cost": money(&base, st::minor_of(r, "cost_minor")),
            "hidden": st::bool_of(r, "hidden"),
        }));
    }
    Ok(Value::Array(out))
}

/// `gold.plating.move {side, plating_id, qty, party_id, price_minor?, account_id?, date?, note?}`:
/// `sell` bills the customer, `buy` records the plater's charge; `{id, number}`. `qty` is pieces
/// or grams, by the kind. With `account_id` it is paid at once.
pub async fn movement(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    if let Some(r) = replay(ctx, "plating_move").await? {
        return Ok(
            json!({ "id": st::id_of(&r)?, "number": st::str_of(&r, "number").unwrap_or("") }),
        );
    }
    let side = in_str(input, "side").unwrap_or("");
    if !matches!(side, "sell" | "buy") {
        return Err(field_err("side", "validation", "unknown kind"));
    }
    let kid = in_uuid(input, "plating_id")
        .ok_or_else(|| field_err("plating_id", "gold.plating.required", "choose a plating"))?;
    let kind = st::get(ctx, APP, "plating", kid).await?;
    if st::bool_of(&kind, "hidden") {
        return Err(field_err(
            "plating_id",
            "gold.plating.hidden",
            "this plating is hidden",
        ));
    }
    let by_piece = st::str_of(&kind, "basis") != Some("gram");
    let n = mg_of(input.get("qty"))
        .filter(|q| (1..=1_000_000_000).contains(q) && (!by_piece || q % 1000 == 0))
        .ok_or_else(|| {
            field_err(
                "qty",
                "gold.plating.qty",
                "give whole pieces or a weight above zero",
            )
        })?;
    let p = party(
        ctx,
        in_uuid(input, "party_id"),
        "party_id",
        "gold.plating.party_required",
    )
    .await?;
    let pid = st::id_of(&p)?;
    let date = in_date(ctx, input, "date").await?;
    let books = ensure_books(ctx).await?;
    let base = books.base.as_str();
    let list_price = if side == "sell" {
        "price_minor"
    } else {
        "cost_minor"
    };
    let price = match input.get("price_minor") {
        None | Some(Value::Null) => Some(st::minor_of(&kind, list_price)),
        _ => in_minor(input, "price_minor"),
    }
    .filter(|p| *p > 0)
    .ok_or_else(|| field_err("price_minor", "validation", "the price must be above zero"))?;
    // `n` is in thousandths; round half up
    let total = (price * n + 500) / 1000;
    let mut lines = if side == "sell" {
        vec![
            LineDraft::dr(AccountRef::key("ar"), base, total).party(pid),
            LineDraft::cr(AccountRef::key("plating_income"), base, total),
        ]
    } else {
        vec![
            LineDraft::dr(AccountRef::key("plating_cost"), base, total),
            LineDraft::cr(AccountRef::key("ap"), base, total).party(pid),
        ]
    };
    let paid = in_uuid(input, "account_id");
    if side == "sell" {
        let owes = if paid.is_some() { 0 } else { total };
        crate::credit::check(ctx, input, pid, 0, owes).await?;
    }
    if let Some(a) = paid {
        let account = crate::voucher::cash_account(ctx, Some(a), &books, "account_id").await?;
        if side == "sell" {
            lines.push(LineDraft::dr(AccountRef::Id(account), base, total));
            lines.push(LineDraft::cr(AccountRef::key("ar"), base, total).party(pid));
        } else {
            lines.push(LineDraft::dr(AccountRef::key("ap"), base, total).party(pid));
            lines.push(LineDraft::cr(AccountRef::Id(account), base, total));
        }
    }
    let rec = json!({
        "date": date,
        "side": side,
        "plating": kid.to_string(),
        "party": pid.to_string(),
        "qty_milli": st::minor_json(n),
        "price_minor": st::minor_json(price),
        "total_minor": st::minor_json(total),
        "note": in_str(input, "note"),
        "state": "draft",
    });
    let memo = format!(
        "Plating {side}: {}",
        st::str_of(&kind, "name").unwrap_or("")
    );
    post_doc(
        ctx,
        &PLATING_MOVE,
        rec,
        "gold_voucher",
        "journal",
        &date,
        memo,
        lines,
    )
    .await
}

/// `gold.plating.void {id}`: reverse the document's entry (today) and mark it void.
pub async fn void(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which document"))?;
    let rec = st::get(ctx, APP, "plating_move", id).await?;
    if st::str_of(&rec, "state") == Some("void") {
        return Ok(json!({ "ok": true }));
    }
    if let Some(entry) = st::uuid_of(&rec, "journal_entry") {
        let memo = sarbast_posting::strict::void_memo(
            "plating document",
            st::str_of(&rec, "number"),
            input,
        );
        reverse(ctx, entry, &today(ctx).await?, Some(&memo)).await?;
    }
    records::update(
        ctx,
        &PLATING_MOVE,
        id,
        st::version_of(&rec),
        st::rec(json!({ "state": "void" })),
    )
    .await
    .map_err(sarbast_posting::errors::map_store)?;
    Ok(json!({ "ok": true }))
}

/// `gold.plating.history`: the latest plating documents.
pub async fn history(ctx: &Ctx) -> Result<Value> {
    let base = base_code(ctx).await?;
    let recs = st::list_all(ctx, APP, "plating_move", None, &["-date", "-number"]).await?;
    let ids: Vec<Uuid> = recs
        .iter()
        .filter_map(|r| st::uuid_of(r, "party"))
        .collect();
    let names = party_names(ctx, &ids).await?;
    let kinds: HashMap<Uuid, String> = st::list_all(ctx, APP, "plating", None, &[])
        .await?
        .iter()
        .filter_map(|c| Some((st::id_of(c).ok()?, st::str_of(c, "name")?.to_string())))
        .collect();
    let mut out = Vec::new();
    for r in recs
        .iter()
        .filter(|r| st::str_of(r, "state") != Some("draft"))
        .take(100)
    {
        out.push(json!({
            "id": st::id_of(r)?,
            "number": st::str_of(r, "number").unwrap_or(""),
            "date": st::str_of(r, "date").unwrap_or(""),
            "side": st::str_of(r, "side").unwrap_or(""),
            "plating": st::uuid_of(r, "plating").and_then(|c| kinds.get(&c)),
            "party": st::uuid_of(r, "party").and_then(|p| names.get(&p)),
            "qty": grams(st::minor_of(r, "qty_milli")),
            "total": money(&base, st::minor_of(r, "total_minor")),
            "void": st::str_of(r, "state") == Some("void"),
        }));
    }
    Ok(Value::Array(out))
}

const COLORS: [&str; 4] = ["yellow", "white", "two_tone", "plast"];

/// `gold.plater_fee.save {id?, plater_party_id, color, fee_minor, hidden?}`; `{id}`. One fee per
/// plater and colour: saving the pair again changes it, `hidden` takes it off the list.
pub async fn fee_save(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let plater = party(
        ctx,
        in_uuid(input, "plater_party_id"),
        "plater_party_id",
        "required",
    )
    .await?;
    let plater = st::id_of(&plater)?.to_string();
    let color = in_str(input, "color")
        .filter(|c| COLORS.contains(c))
        .ok_or_else(|| field_err("color", "validation", "unknown colour"))?;
    let fee = in_minor(input, "fee_minor")
        .filter(|f| *f >= 0)
        .ok_or_else(|| field_err("fee_minor", "validation", "bad amount"))?;
    let hidden = input
        .get("hidden")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let rec = json!({
        "plater": plater,
        "color": color,
        "fee_minor": st::minor_json(fee),
        "hidden": hidden,
    });
    let old = match in_uuid(input, "id") {
        Some(id) => Some(st::get(ctx, APP, "plater_fee", id).await?),
        None => {
            let pair = json!({ "plater": plater, "color": color });
            st::find_one(ctx, APP, "plater_fee", pair).await?
        }
    };
    let id = match old {
        Some(old) => {
            let id = st::id_of(&old)?;
            let version = st::version_of(&old);
            st::update(ctx, APP, "plater_fee", id, version, &st::rec(rec), &[]).await?;
            id
        }
        None => st::id_of(&st::create(ctx, APP, "plater_fee", &st::rec(rec), &[]).await?)?,
    };
    Ok(json!({ "id": id }))
}

/// `gold.plater_fee.list`: what each plater charges per gram, by colour.
pub async fn fee_list(ctx: &Ctx) -> Result<Value> {
    let base = base_code(ctx).await?;
    let recs = st::list_all(ctx, APP, "plater_fee", None, &["color"]).await?;
    let ids: Vec<Uuid> = recs
        .iter()
        .filter_map(|r| st::uuid_of(r, "plater"))
        .collect();
    let names = party_names(ctx, &ids).await?;
    let mut out = Vec::with_capacity(recs.len());
    for r in recs.iter().filter(|r| !st::bool_of(r, "hidden")) {
        let plater = st::uuid_of(r, "plater");
        out.push(json!({
            "id": st::id_of(r)?,
            "plater_id": plater,
            "plater": plater.and_then(|p| names.get(&p)),
            "color": st::str_of(r, "color").unwrap_or(""),
            "fee": money(&base, st::minor_of(r, "fee_minor")),
        }));
    }
    Ok(Value::Array(out))
}
