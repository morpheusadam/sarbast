//! Loose stones (انبار سنگ): stone kinds with prices per carat, and documents weighed in carats.
//! Each kind has its own ledger unit (3 decimals), so its stock is a plain balance.

use std::collections::HashMap;

use sarbast_posting::posting::reverse;
use sarbast_posting::{AccountRef, LineDraft, modules, records, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::{
    APP, STONE_MOVE, account_id, balance, base_code, ensure_books, field_err, grams, in_date,
    in_int, in_minor, in_str, in_uuid, mg_of, money, party, party_names, post_doc, replay, today,
    unit_id,
};

/// `gold.stone.save {id?, name, name_en?, cut?, buy_minor, sell_minor, hidden?}`: add or change a
/// stone kind (prices are per carat); `{id}`.
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let name = in_str(input, "name")
        .ok_or_else(|| field_err("name", "required", "the stone needs a name"))?;
    let price = |k: &str| match input.get(k) {
        None | Some(Value::Null) => Ok(0),
        _ => in_minor(input, k)
            .filter(|p| *p >= 0)
            .ok_or_else(|| field_err(k, "validation", "bad amount")),
    };
    let mut rec = json!({
        "name": name,
        "name_en": in_str(input, "name_en").unwrap_or(""),
        "cut": in_str(input, "cut").unwrap_or(""),
        "buy_minor": st::minor_json(price("buy_minor")?),
        "sell_minor": st::minor_json(price("sell_minor")?),
        "hidden": input.get("hidden").and_then(Value::as_bool).unwrap_or(false),
    });
    if let Some(c) = input.get("currency").and_then(Value::as_str) {
        rec["currency"] = json!(c.trim());
    }
    let id = match in_uuid(input, "id") {
        Some(id) => {
            let old = st::get(ctx, APP, "stone", id).await?;
            st::update(
                ctx,
                APP,
                "stone",
                id,
                st::version_of(&old),
                &st::rec(rec),
                &[],
            )
            .await?;
            id
        }
        None => {
            // the stone accounts must exist before the first document
            ensure_books(ctx).await?;
            let tail = Uuid::now_v7().simple().to_string();
            let code = format!("STONE-{}", &tail[tail.len() - 12..]);
            st::create(
                ctx,
                "ledger",
                "unit",
                &st::rec(json!({ "code": code, "name": name, "kind": "commodity", "scale": 3 })),
                &[],
            )
            .await
            .map_err(sarbast_posting::errors::map_store)?;
            rec["unit_code"] = json!(code);
            st::id_of(&st::create(ctx, APP, "stone", &st::rec(rec), &[]).await?)?
        }
    };
    Ok(json!({ "id": id }))
}

fn dr(account: &str, unit: &str, amount: i128) -> LineDraft {
    LineDraft::dr(AccountRef::key(account), unit, amount)
}

fn cr(account: &str, unit: &str, amount: i128) -> LineDraft {
    LineDraft::cr(AccountRef::key(account), unit, amount)
}

/// Stock of a stone kind in thousandths of a carat.
async fn stock(ctx: &Ctx, unit: &str) -> Result<i128> {
    match (
        account_id(ctx, "stone_stock").await?,
        unit_id(ctx, unit).await?,
    ) {
        (Some(a), Some(u)) => balance(ctx, a, u, None).await,
        _ => Ok(0),
    }
}

/// `gold.stone.list`: the stone kinds with the carats on hand.
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let base = base_code(ctx).await?;
    let recs = st::list_all(ctx, APP, "stone", None, &["name"]).await?;
    let mut out = Vec::with_capacity(recs.len());
    for r in &recs {
        let unit = st::str_of(r, "unit_code").unwrap_or("");
        out.push(json!({
            "id": st::id_of(r)?,
            "name": st::str_of(r, "name").unwrap_or(""),
            "name_en": st::str_of(r, "name_en").unwrap_or(""),
            "cut": st::str_of(r, "cut").unwrap_or(""),
            "currency": st::str_of(r, "currency").unwrap_or(""),
            "buy": money(&base, st::minor_of(r, "buy_minor")),
            "sell": money(&base, st::minor_of(r, "sell_minor")),
            "hidden": st::bool_of(r, "hidden"),
            "stock": grams(stock(ctx, unit).await?),
        }));
    }
    Ok(Value::Array(out))
}

/// Carats (thousandths) set in each piece, per stone kind: sets less unsets.
pub(crate) async fn set_stones(ctx: &Ctx) -> Result<HashMap<Uuid, HashMap<Uuid, i128>>> {
    let mut out: HashMap<Uuid, HashMap<Uuid, i128>> = HashMap::new();
    for r in st::list_all(ctx, APP, "stone_move", None, &[]).await? {
        let sign = match st::str_of(&r, "side") {
            Some("set") => 1,
            Some("unset") => -1,
            _ => continue,
        };
        if st::str_of(&r, "state") != Some("posted") {
            continue;
        }
        if let (Some(tag), Some(stone)) = (st::uuid_of(&r, "tag"), st::uuid_of(&r, "stone")) {
            *out.entry(tag).or_default().entry(stone).or_default() +=
                sign * st::minor_of(&r, "carats_milli");
        }
    }
    Ok(out)
}

/// `gold.tag.breakdown {id}`: take a piece apart. Its stones go back to the loose store, the piece
/// is closed and its gold stays in stock as loose metal.
pub async fn breakdown(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which piece"))?;
    let tag = st::get(ctx, APP, "tag", id).await?;
    match st::str_of(&tag, "status") {
        Some("broken") => return Ok(json!({ "ok": true })),
        Some("in_stock") => {}
        _ => {
            return Err(field_err(
                "id",
                "gold.tag.not_in_stock",
                "only a piece in stock can be taken apart",
            ));
        }
    }
    let date = today(ctx).await?;
    let code = st::str_of(&tag, "tag").unwrap_or("");
    let set = set_stones(ctx).await?.remove(&id).unwrap_or_default();
    for (sid, n) in set.into_iter().filter(|(_, n)| *n > 0) {
        let stone = st::get(ctx, APP, "stone", sid).await?;
        let unit = st::str_of(&stone, "unit_code").unwrap_or("");
        let rec = json!({
            "date": date,
            "side": "unset",
            "stone": sid.to_string(),
            "tag": id.to_string(),
            "carats_milli": st::minor_json(n),
            "price_minor": st::minor_json(0),
            "total_minor": st::minor_json(0),
            "state": "draft",
        });
        post_doc(
            ctx,
            &STONE_MOVE,
            rec,
            "gold_voucher",
            "journal",
            &date,
            format!("Stones out of piece {code}"),
            vec![
                dr("stone_stock", unit, n).with_base(0),
                cr("stone_cost", unit, n).with_base(0),
            ],
        )
        .await?;
    }
    st::update(
        ctx,
        APP,
        "tag",
        id,
        st::version_of(&tag),
        &st::rec(json!({ "status": "broken" })),
        &[],
    )
    .await?;
    Ok(json!({ "ok": true }))
}

/// `gold.stone.move {side, stone_id, carats, party_id?, price_minor?, account_id?, tag_id?, date?,
/// note?}`: buy, sell, use, set into a piece (`tag_id`) or opening stock; `{id, number}`. The price is per carat. With
/// `account_id` a buy or sale is paid at once from that cash box or bank.
pub async fn movement(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    if let Some(r) = replay(ctx, "stone_move").await? {
        return Ok(
            json!({ "id": st::id_of(&r)?, "number": st::str_of(&r, "number").unwrap_or("") }),
        );
    }
    let side = in_str(input, "side").unwrap_or("");
    if !matches!(side, "buy" | "sell" | "use" | "set" | "opening") {
        return Err(field_err("side", "validation", "unknown kind"));
    }
    let sid = in_uuid(input, "stone_id")
        .ok_or_else(|| field_err("stone_id", "gold.stone.required", "choose a stone"))?;
    let stone = st::get(ctx, APP, "stone", sid).await?;
    let trade = matches!(side, "buy" | "sell");
    if st::bool_of(&stone, "hidden") && trade {
        return Err(field_err(
            "stone_id",
            "gold.stone.hidden",
            "this stone is hidden",
        ));
    }
    let unit = st::str_of(&stone, "unit_code").unwrap_or("").to_string();
    // carats carry three decimals, like grams
    let n = mg_of(input.get("carats"))
        .filter(|c| (1..=1_000_000_000).contains(c))
        .ok_or_else(|| {
            field_err(
                "carats",
                "gold.stone.carats",
                "the carats must be above zero",
            )
        })?;
    let pid = if trade {
        let p = party(
            ctx,
            in_uuid(input, "party_id"),
            "party_id",
            "gold.stone.party_required",
        )
        .await?;
        Some(st::id_of(&p)?)
    } else {
        None
    };
    let tag = if side == "set" {
        let tid = in_uuid(input, "tag_id")
            .ok_or_else(|| field_err("tag_id", "required", "which piece"))?;
        let t = st::get(ctx, APP, "tag", tid).await?;
        if !matches!(st::str_of(&t, "status"), Some("in_stock" | "consigned_in")) {
            return Err(field_err(
                "tag_id",
                "gold.tag.not_in_stock",
                "only a piece in stock takes stones",
            ));
        }
        Some(tid)
    } else {
        None
    };
    if matches!(side, "sell" | "use" | "set")
        && stock(ctx, &unit).await? < n
        && !crate::common::negative_stock_allowed(ctx).await?
    {
        return Err(field_err(
            "carats",
            "gold.stone.no_stock",
            "not that much in stock",
        ));
    }
    let date = in_date(ctx, input, "date").await?;
    let books = ensure_books(ctx).await?;
    let base = books.base.as_str();
    let price = if trade {
        in_minor(input, "price_minor")
            .filter(|p| *p > 0)
            .ok_or_else(|| field_err("price_minor", "validation", "the price must be above zero"))?
    } else {
        0
    };
    // the price is per carat and `n` is in thousandths; round half up
    let total = (price * n + 500) / 1000;
    let stock_in = |l: LineDraft| l.with_base(0);
    let mut lines = match (side, pid) {
        ("buy", Some(p)) => vec![
            stock_in(dr("stone_stock", &unit, n)),
            stock_in(cr("stone_cost", &unit, n)),
            dr("gold_purchases", base, total),
            cr("ap", base, total).party(p),
        ],
        ("sell", Some(p)) => vec![
            stock_in(dr("stone_cost", &unit, n)),
            stock_in(cr("stone_stock", &unit, n)),
            dr("ar", base, total).party(p),
            cr("gold_sales", base, total),
        ],
        ("use" | "set", _) => vec![
            stock_in(dr("stone_cost", &unit, n)),
            stock_in(cr("stone_stock", &unit, n)),
        ],
        _ => vec![
            stock_in(dr("stone_stock", &unit, n)),
            stock_in(cr("gold_opening", &unit, n)),
        ],
    };
    let paid = in_uuid(input, "account_id").filter(|_| trade);
    if let ("sell", Some(p)) = (side, pid) {
        let owes = if paid.is_some() { 0 } else { total };
        crate::credit::check(ctx, input, p, 0, owes).await?;
    }
    if let (Some(a), Some(p)) = (paid, pid) {
        let account = crate::voucher::cash_account(ctx, Some(a), &books, "account_id").await?;
        if side == "sell" {
            lines.push(LineDraft::dr(AccountRef::Id(account), base, total));
            lines.push(cr("ar", base, total).party(p));
        } else {
            lines.push(dr("ap", base, total).party(p));
            lines.push(LineDraft::cr(AccountRef::Id(account), base, total));
        }
    }
    let mut rec = json!({
        "date": date,
        "side": side,
        "stone": sid.to_string(),
        "party": pid.map(|p| p.to_string()),
        "tag": tag.map(|t| t.to_string()),
        "carats_milli": st::minor_json(n),
        "price_minor": st::minor_json(price),
        "total_minor": st::minor_json(total),
        "note": in_str(input, "note"),
        "state": "draft",
    });
    // what the stones look like and how the setter is paid: kept on the document, not posted
    if let Some(c) = in_int(input, "count") {
        if c < 0 {
            return Err(field_err("count", "validation", "bad count"));
        }
        rec["count"] = json!(c);
    }
    for k in ["size", "color", "cut"] {
        if let Some(v) = in_str(input, k) {
            rec[k] = json!(v);
        }
    }
    if let Some(v) = in_str(input, "weight_effect") {
        if !matches!(v, "auto" | "none" | "counts") {
            return Err(field_err("weight_effect", "validation", "unknown value"));
        }
        rec["weight_effect"] = json!(v);
    }
    let setting = in_minor(input, "setting_fee_minor")
        .filter(|f| *f >= 0)
        .ok_or_else(|| field_err("setting_fee_minor", "validation", "bad amount"))?;
    if setting > 0 {
        rec["setting_fee_minor"] = json!(st::minor_json(setting));
    }
    let memo = format!(
        "Stones {side}: {}",
        st::str_of(&stone, "name").unwrap_or("")
    );
    post_doc(
        ctx,
        &STONE_MOVE,
        rec,
        "gold_voucher",
        "journal",
        &date,
        memo,
        lines,
    )
    .await
}

/// `gold.stone.void {id}`: reverse the document's entry (today) and mark it void.
pub async fn void(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which document"))?;
    let rec = st::get(ctx, APP, "stone_move", id).await?;
    if st::str_of(&rec, "state") == Some("void") {
        return Ok(json!({ "ok": true }));
    }
    // a breakdown is final, and stones leave with a sold or broken piece
    let side = st::str_of(&rec, "side");
    let gone = match st::uuid_of(&rec, "tag") {
        Some(t) if side == Some("set") => !matches!(
            st::str_of(&st::get(ctx, APP, "tag", t).await?, "status"),
            Some("in_stock" | "consigned_in")
        ),
        _ => false,
    };
    if side == Some("unset") || gone {
        return Err(field_err(
            "id",
            "gold.stone.final",
            "this document can no longer be voided",
        ));
    }
    if let Some(entry) = st::uuid_of(&rec, "journal_entry") {
        let memo = format!(
            "Void stone document {}",
            st::str_of(&rec, "number").unwrap_or("")
        );
        reverse(ctx, entry, &today(ctx).await?, Some(&memo)).await?;
    }
    records::update(
        ctx,
        &STONE_MOVE,
        id,
        st::version_of(&rec),
        st::rec(json!({ "state": "void" })),
    )
    .await
    .map_err(sarbast_posting::errors::map_store)?;
    Ok(json!({ "ok": true }))
}

/// `gold.stone.history`: the latest stone documents.
pub async fn history(ctx: &Ctx) -> Result<Value> {
    let base = base_code(ctx).await?;
    let recs = st::list_all(ctx, APP, "stone_move", None, &["-date", "-number"]).await?;
    let ids: Vec<Uuid> = recs
        .iter()
        .filter_map(|r| st::uuid_of(r, "party"))
        .collect();
    let names = party_names(ctx, &ids).await?;
    let stones: HashMap<Uuid, String> = st::list_all(ctx, APP, "stone", None, &[])
        .await?
        .iter()
        .filter_map(|c| Some((st::id_of(c).ok()?, st::str_of(c, "name")?.to_string())))
        .collect();
    let tags: HashMap<Uuid, String> = st::list_all(ctx, APP, "tag", None, &[])
        .await?
        .iter()
        .filter_map(|t| Some((st::id_of(t).ok()?, st::str_of(t, "tag")?.to_string())))
        .collect();
    let mut out = Vec::new();
    for r in recs
        .iter()
        .filter(|r| st::str_of(r, "state") != Some("draft"))
        .take(100)
    {
        let mut row = json!({
            "id": st::id_of(r)?,
            "number": st::str_of(r, "number").unwrap_or(""),
            "date": st::str_of(r, "date").unwrap_or(""),
            "side": st::str_of(r, "side").unwrap_or(""),
            "stone": st::uuid_of(r, "stone").and_then(|c| stones.get(&c)),
            "party": st::uuid_of(r, "party").and_then(|p| names.get(&p)),
            "tag": st::uuid_of(r, "tag").and_then(|t| tags.get(&t)),
            "carats": grams(st::minor_of(r, "carats_milli")),
            "total": money(&base, st::minor_of(r, "total_minor")),
            "void": st::str_of(r, "state") == Some("void"),
        });
        if let Some(c) = st::int_of(r, "count") {
            row["count"] = json!(c);
        }
        for k in ["size", "color", "cut", "weight_effect"] {
            if let Some(v) = st::str_of(r, k).filter(|v| !v.is_empty()) {
                row[k] = json!(v);
            }
        }
        let setting = st::minor_of(r, "setting_fee_minor");
        if setting > 0 {
            row["setting_fee_minor"] = json!(setting.to_string());
        }
        out.push(row);
    }
    Ok(Value::Array(out))
}
