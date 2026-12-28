//! Workshop (کارگاه): metal given to a craftsman, finished work and filings coming back, the
//! making charge owed and the loss written off. What the craftsman holds is its own metal account,
//! apart from what they owe as a trading party.

use sarbast_posting::posting::reverse;
use sarbast_posting::{AccountRef, LineDraft, modules, records, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::{
    APP, WORKSHOP_MOVE, XAU, account_id, base_code, ensure_books, field_err, grams, in_date,
    in_minor, in_str, in_uuid, mg_of, money, party, party_balances, party_names, post_doc, purity,
    replay, today,
};

const SIDES: [&str; 4] = ["issue", "receive", "filings", "loss"];

fn metal_dr(account: &str, fine: i128) -> LineDraft {
    LineDraft::dr(AccountRef::key(account), XAU, fine).with_base(0)
}

fn metal_cr(account: &str, fine: i128) -> LineDraft {
    LineDraft::cr(AccountRef::key(account), XAU, fine).with_base(0)
}

/// `gold.workshop.move {side, party_id, weight, purity, wage_minor?, account_id?, date?, note?}`:
/// `issue` gives metal, `receive` takes finished work back (with the making charge), `filings`
/// takes sweepings back, `loss` writes off what will not come back; `{id, number}`.
pub async fn movement(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    if let Some(r) = replay(ctx, "workshop_move").await? {
        return Ok(
            json!({ "id": st::id_of(&r)?, "number": st::str_of(&r, "number").unwrap_or("") }),
        );
    }
    let side = in_str(input, "side").unwrap_or("");
    if !SIDES.contains(&side) {
        return Err(field_err("side", "validation", "unknown kind"));
    }
    let p = party(
        ctx,
        in_uuid(input, "party_id"),
        "party_id",
        "gold.workshop.party_required",
    )
    .await?;
    let pid = st::id_of(&p)?;
    let weight = mg_of(input.get("weight"))
        .filter(|w| *w > 0)
        .ok_or_else(|| {
            field_err(
                "weight",
                "gold.workshop.weight",
                "the weight must be above zero",
            )
        })?;
    let basis = purity(ctx).await?.bp(24);
    let bp = crate::assay::purity_bp(input, "purity", basis)?;
    let fine = crate::convert::fine_of(weight, i128::from(bp), basis);
    // only finished work carries a making charge
    let wage = if side == "receive" {
        let w = in_minor(input, "wage_minor").unwrap_or(0);
        if w < 0 {
            return Err(field_err("wage_minor", "validation", "bad amount"));
        }
        w
    } else {
        0
    };
    let date = in_date(ctx, input, "date").await?;
    let group = label_ref(ctx, input, "group_id", "work_group").await?;
    let kind = label_ref(ctx, input, "kind_id", "work_kind").await?;
    let books = ensure_books(ctx).await?;
    let base = books.base.as_str();
    let mut lines = match side {
        "issue" => vec![
            metal_dr("gold_workshop", fine).party(pid),
            metal_cr("gold_stock", fine),
        ],
        "loss" => vec![
            metal_dr("gold_workshop_loss", fine),
            metal_cr("gold_workshop", fine).party(pid),
        ],
        _ => vec![
            metal_dr("gold_stock", fine),
            metal_cr("gold_workshop", fine).party(pid),
        ],
    };
    if wage > 0 {
        lines.push(LineDraft::dr(
            AccountRef::key("gold_making_cost"),
            base,
            wage,
        ));
        lines.push(LineDraft::cr(AccountRef::key("ap"), base, wage).party(pid));
        if let Some(a) = in_uuid(input, "account_id") {
            let account = crate::voucher::cash_account(ctx, Some(a), &books, "account_id").await?;
            lines.push(LineDraft::dr(AccountRef::key("ap"), base, wage).party(pid));
            lines.push(LineDraft::cr(AccountRef::Id(account), base, wage));
        }
    }
    crate::common::check_stock_out(ctx, "weight", &lines).await?;
    let rec = json!({
        "date": date,
        "side": side,
        "party": pid.to_string(),
        "weight_mg": st::minor_json(weight),
        "purity_bp": bp,
        "fine_mg": st::minor_json(fine),
        "wage_minor": st::minor_json(wage),
        "group": group,
        "kind": kind,
        "note": in_str(input, "note"),
        "state": "draft",
    });
    post_doc(
        ctx,
        &WORKSHOP_MOVE,
        rec,
        "gold_voucher",
        "journal",
        &date,
        format!("Workshop {side}"),
        lines,
    )
    .await
}

/// An optional group or work-kind reference of a workshop document; it must exist.
async fn label_ref(ctx: &Ctx, input: &Value, key: &str, model: &str) -> Result<Option<String>> {
    let Some(id) = in_uuid(input, key) else {
        return Ok(None);
    };
    st::get(ctx, APP, model, id)
        .await
        .map_err(|_| field_err(key, "validation", "unknown group or work kind"))?;
    Ok(Some(id.to_string()))
}

/// `gold.workshop.void {id}`: reverse the document's entry (today) and mark it void.
pub async fn void(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which document"))?;
    let rec = st::get(ctx, APP, "workshop_move", id).await?;
    if st::str_of(&rec, "state") == Some("void") {
        return Ok(json!({ "ok": true }));
    }
    if let Some(entry) = st::uuid_of(&rec, "journal_entry") {
        let memo = sarbast_posting::strict::void_memo(
            "workshop document",
            st::str_of(&rec, "number"),
            input,
        );
        reverse(ctx, entry, &today(ctx).await?, Some(&memo)).await?;
    }
    records::update(
        ctx,
        &WORKSHOP_MOVE,
        id,
        st::version_of(&rec),
        st::rec(json!({ "state": "void" })),
    )
    .await
    .map_err(sarbast_posting::errors::map_store)?;
    Ok(json!({ "ok": true }))
}

/// Names of a group or work-kind model, by id.
async fn label_names(ctx: &Ctx, model: &str) -> Result<std::collections::HashMap<Uuid, String>> {
    let rows = st::list_all(ctx, APP, model, None, &["code"]).await?;
    Ok(rows
        .iter()
        .filter_map(|r| Some((st::id_of(r).ok()?, st::str_of(r, "name")?.to_string())))
        .collect())
}

/// `gold.workshop.list`: what each craftsman holds, in grams of the reference karat (positive =
/// our metal with them), and the latest documents.
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let pur = purity(ctx).await?;
    let base = base_code(ctx).await?;
    let held = match (
        account_id(ctx, "gold_workshop").await?,
        crate::common::unit_id(ctx, XAU).await?,
    ) {
        (Some(a), Some(u)) => party_balances(ctx, a, u).await?,
        _ => Vec::new(),
    };
    let recs = st::list_all(ctx, APP, "workshop_move", None, &["-date", "-number"]).await?;
    let mut ids: Vec<Uuid> = recs
        .iter()
        .filter_map(|r| st::uuid_of(r, "party"))
        .collect();
    ids.extend(held.iter().map(|r| r.0));
    let names = party_names(ctx, &ids).await?;
    let groups = label_names(ctx, "work_group").await?;
    let kinds = label_names(ctx, "work_kind").await?;
    let craftsmen: Vec<Value> = held
        .iter()
        .filter(|r| r.1 != 0)
        .map(|r| {
            json!({
                "party_id": r.0,
                "party": names.get(&r.0),
                "metal": grams(pur.as_ref_karat(r.1)),
            })
        })
        .collect();
    let mut documents = Vec::new();
    for r in recs
        .iter()
        .filter(|r| st::str_of(r, "state") != Some("draft"))
        .take(200)
    {
        let bp = st::int_of(r, "purity_bp").unwrap_or(0);
        documents.push(json!({
            "id": st::id_of(r)?,
            "number": st::str_of(r, "number").unwrap_or(""),
            "date": st::str_of(r, "date").unwrap_or(""),
            "side": st::str_of(r, "side"),
            "party": st::uuid_of(r, "party").and_then(|p| names.get(&p)),
            "weight": grams(st::minor_of(r, "weight_mg")),
            "purity": format!("{}.{}", bp / 10, bp % 10),
            "wage": money(&base, st::minor_of(r, "wage_minor")),
            "group": st::uuid_of(r, "group").and_then(|g| groups.get(&g)),
            "kind": st::uuid_of(r, "kind").and_then(|k| kinds.get(&k)),
            "void": st::str_of(r, "state") == Some("void"),
        }));
    }
    Ok(json!({ "craftsmen": craftsmen, "documents": documents }))
}
