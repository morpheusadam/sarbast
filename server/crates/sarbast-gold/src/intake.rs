//! Tag register: intake batches that put tagged pieces into stock (and the metal on the ledger),
//! and corrections of a piece that is still in stock.

use std::collections::HashSet;

use sarbast_posting::{AccountRef, Code, EntryDraft, LineDraft, post, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::{
    APP, INTAKE, XAU, ensure_books, field_err, grams, in_int, in_minor, in_str, in_uuid, mg_of,
    party, post_doc, purity, rec_mg, replay, today,
};

const MAX_ROWS: usize = 200;
const PREFIX: &str = "T-";

fn key(name: &str) -> AccountRef {
    AccountRef::key(name)
}

/// The editable data of one piece.
struct Piece {
    tag: Option<String>,
    name: String,
    category: Option<String>,
    karat: i64,
    weight_mg: i128,
    wage_mode: &'static str,
    wage: i128,
    stone: i128,
    kind: &'static str,
    /// Descriptive texts: colour, size, showcase, maker.
    colour: Option<String>,
    size: Option<String>,
    showcase: Option<String>,
    section: Option<String>,
    maker: Option<String>,
    /// Percent making charge, in thousandths of a percent.
    wage_percent: i128,
    cost: i128,
    stone_weight_mg: i128,
    base_code: Option<String>,
    /// The gold item master this piece is made from (SB-56).
    item_code: Option<String>,
    /// Pieces the tag stands for.
    count: i64,
    /// Identity card (TKAR_PIC): base name, sale code, note, metal.
    base_name: Option<String>,
    sale_code: Option<String>,
    note: Option<String>,
    metal: &'static str,
    /// Base weight, gold percents and factor, in thousandths.
    base_weight_mg: i128,
    gold_pct_sale: i128,
    gold_pct_base: i128,
    factor: i128,
    /// Printed price and base making charge, in minor units.
    printed_price: i128,
    base_wage: i128,
}

impl Piece {
    ///  is the gold setting that makes the count compulsory.
    fn read(v: &Value, at: &str, force_count: bool) -> Result<Self> {
        let path = |f: &str| format!("{at}{f}");
        let name = in_str(v, "name")
            .filter(|n| n.chars().count() <= 200)
            .ok_or_else(|| field_err(&path("name"), "gold.tag.name_required", "name the piece"))?;
        let tag = in_str(v, "tag");
        if tag.is_some_and(|t| t.chars().count() > 40) {
            return Err(field_err(
                &path("tag"),
                "validation",
                "40 characters at most",
            ));
        }
        let category = in_str(v, "category");
        if category.is_some_and(|c| c.chars().count() > 100) {
            return Err(field_err(
                &path("category"),
                "validation",
                "100 characters at most",
            ));
        }
        let karat = in_int(v, "karat")
            .filter(|k| (1..=24).contains(k))
            .ok_or_else(|| field_err(&path("karat"), "validation", "karat is 1 to 24"))?;
        let weight_mg = mg_of(v.get("weight")).filter(|w| *w > 0).ok_or_else(|| {
            field_err(
                &path("weight"),
                "gold.tag.weight_positive",
                "the weight must be above zero",
            )
        })?;
        let wage_mode = match in_str(v, "wage_mode") {
            Some("per_gram") => "per_gram",
            Some("fixed") | None => "fixed",
            Some("percent") => "percent",
            Some(_) => {
                return Err(field_err(
                    &path("wage_mode"),
                    "validation",
                    "per_gram, fixed or percent",
                ));
            }
        };
        let amount = |f: &str| {
            in_minor(v, f)
                .filter(|a| *a >= 0)
                .ok_or_else(|| field_err(&path(f), "validation", "bad amount"))
        };
        let kind = match in_str(v, "kind") {
            Some("plain") | None => "plain",
            Some("stones") => "stones",
            Some("jewel") => "jewel",
            Some(_) => {
                return Err(field_err(
                    &path("kind"),
                    "validation",
                    "plain, stones or jewel",
                ));
            }
        };
        let text = |f: &str| match in_str(v, f) {
            Some(t) if t.chars().count() > 100 => {
                Err(field_err(&path(f), "validation", "100 characters at most"))
            }
            t => Ok(t.map(str::to_string)),
        };
        let milli = |f: &str| match v.get(f) {
            None | Some(Value::Null) => Ok(0),
            Some(Value::String(s)) if s.trim().is_empty() => Ok(0),
            x => mg_of(x)
                .filter(|n| *n >= 0)
                .ok_or_else(|| field_err(&path(f), "validation", "bad number")),
        };
        let cost = match v.get("cost_minor") {
            None | Some(Value::Null) => 0,
            Some(_) => amount("cost_minor")?,
        };
        let base_code = match in_str(v, "base_code") {
            Some(c) if c.chars().count() > 40 => {
                return Err(field_err(
                    &path("base_code"),
                    "validation",
                    "40 characters at most",
                ));
            }
            c => c.map(str::to_string),
        };
        let count = match v.get("count") {
            None | Some(Value::Null) if !force_count => 1,
            None | Some(Value::Null) => {
                return Err(field_err(
                    &path("count"),
                    "gold.tag.count_required",
                    "enter the number of pieces",
                ));
            }
            Some(_) => in_int(v, "count")
                .filter(|c| (1..=100_000).contains(c))
                .ok_or_else(|| field_err(&path("count"), "validation", "1 to 100000"))?,
        };
        let metal = match in_str(v, "metal") {
            Some("gold") | None => "gold",
            Some("platinum") => "platinum",
            Some("silver") => "silver",
            Some(_) => {
                return Err(field_err(
                    &path("metal"),
                    "validation",
                    "gold, platinum or silver",
                ));
            }
        };
        let optional_amount = |f: &str| match v.get(f) {
            None | Some(Value::Null) => Ok(0),
            Some(Value::String(s)) if s.trim().is_empty() => Ok(0),
            Some(_) => amount(f),
        };
        Ok(Self {
            count,
            base_name: text("base_name")?,
            sale_code: text("sale_code")?,
            note: text("note")?,
            metal,
            base_weight_mg: milli("base_weight")?,
            gold_pct_sale: milli("gold_pct_sale")?,
            gold_pct_base: milli("gold_pct_base")?,
            factor: milli("factor")?,
            printed_price: optional_amount("printed_price_minor")?,
            base_wage: optional_amount("base_wage_minor")?,
            wage_percent: milli("wage_percent")?,
            cost,
            stone_weight_mg: milli("stone_weight")?,
            base_code,
            item_code: in_str(v, "item_code").map(str::to_string),
            kind,
            colour: text("colour")?,
            size: text("size")?,
            showcase: text("showcase")?,
            section: text("section")?,
            maker: text("maker")?,
            tag: tag.map(str::to_string),
            name: name.to_string(),
            category: category.map(str::to_string),
            karat,
            weight_mg,
            wage_mode,
            wage: amount("wage_minor")?,
            stone: amount("stone_minor")?,
        })
    }

    fn fields(&self) -> Value {
        json!({
            "name": self.name,
            "category": self.category,
            "karat": self.karat,
            "weight": grams(self.weight_mg),
            "wage_mode": self.wage_mode,
            "wage_minor": st::minor_json(self.wage),
            "stone_minor": st::minor_json(self.stone),
            "kind": self.kind,
            "colour": self.colour,
            "size": self.size,
            "showcase": self.showcase,
            "section": self.section,
            "maker": self.maker,
            "wage_percent": grams(self.wage_percent),
            "cost_minor": st::minor_json(self.cost),
            "stone_weight": grams(self.stone_weight_mg),
            "base_code": self.base_code,
            "item_code": self.item_code,
            "count": self.count,
            "base_name": self.base_name,
            "sale_code": self.sale_code,
            "note": self.note,
            "metal": self.metal,
            "base_weight": grams(self.base_weight_mg),
            "gold_pct_sale": grams(self.gold_pct_sale),
            "gold_pct_base": grams(self.gold_pct_base),
            "factor": grams(self.factor),
            "printed_price_minor": st::minor_json(self.printed_price),
            "base_wage_minor": st::minor_json(self.base_wage),
        })
    }
}

/// Metal in (`fine > 0`) or out of stock, against the supplier's metal account when there is one,
/// else against the account `other_key`.
fn metal_lines(fine: i128, supplier: Option<Uuid>, other_key: &str) -> Vec<LineDraft> {
    let amount = fine.abs();
    let (stock, other) = if fine > 0 {
        (
            LineDraft::dr(key("gold_stock"), XAU, amount),
            match supplier {
                Some(p) => LineDraft::cr(key("gold_party"), XAU, amount).party(p),
                None => LineDraft::cr(key(other_key), XAU, amount),
            },
        )
    } else {
        (
            LineDraft::cr(key("gold_stock"), XAU, amount),
            match supplier {
                Some(p) => LineDraft::dr(key("gold_party"), XAU, amount).party(p),
                None => LineDraft::dr(key(other_key), XAU, amount),
            },
        )
    };
    vec![stock.with_base(0), other.with_base(0)]
}

/// The gold setting that makes the piece count compulsory on a tag.
async fn force_count(ctx: &Ctx) -> Result<bool> {
    let s = crate::settings::get(ctx).await?;
    Ok(s["made_goods"]["force_count"].as_bool().unwrap_or(false))
}

/// `gold.tag.intake`: register a batch of pieces; `{id, number, tags}`. With a supplier the metal
/// is owed to that party, and so is `supplier_wage_minor` when given; without one it is opening
/// stock. With `label_only` the pieces are labels without an identity card: nothing is posted.
pub async fn intake(ctx: &Ctx, input: &Value) -> Result<Value> {
    sarbast_posting::modules::require(ctx, "gold").await?;
    if let Some(r) = replay(ctx, "intake").await? {
        return Ok(json!({
            "id": st::id_of(&r)?,
            "number": st::str_of(&r, "number").unwrap_or(""),
            "tags": r.get("rows").and_then(|v| v.get("tags")).cloned().unwrap_or_else(|| json!([])),
        }));
    }
    let supplier = match in_uuid(input, "party_id") {
        Some(id) => Some(st::id_of(
            &party(ctx, Some(id), "party_id", "validation").await?,
        )?),
        None => None,
    };
    let rows = input.get("rows").and_then(Value::as_array);
    let rows = rows
        .filter(|r| !r.is_empty() && r.len() <= MAX_ROWS)
        .ok_or_else(|| field_err("rows", "gold.tag.no_rows", "1 to 200 pieces"))?;
    let force_count = force_count(ctx).await?;
    let mut filled = Vec::with_capacity(rows.len());
    for (i, r) in rows.iter().enumerate() {
        filled.push(crate::item::fill_row(ctx, r, &format!("rows.{i}.")).await?);
    }
    let mut pieces = filled
        .iter()
        .enumerate()
        .map(|(i, r)| Piece::read(r, &format!("rows.{i}."), force_count))
        .collect::<Result<Vec<_>>>()?;

    // codes: given ones must be free, empty ones continue the highest `T-<number>`
    let existing = st::list_all(ctx, APP, "tag", None, &[]).await?;
    let mut taken: HashSet<String> = existing
        .iter()
        .filter_map(|t| st::str_of(t, "tag").map(str::to_string))
        .collect();
    let mut next = 0u64;
    for code in &taken {
        if let Some(n) = code.strip_prefix(PREFIX).and_then(|n| n.parse().ok()) {
            next = next.max(n);
        }
    }
    for (i, p) in pieces.iter().enumerate() {
        if let Some(t) = &p.tag
            && !taken.insert(t.clone())
        {
            return Err(field_err(
                &format!("rows.{i}.tag"),
                "gold.tag.duplicate",
                "this tag code is already used",
            ));
        }
    }
    for p in pieces.iter_mut().filter(|p| p.tag.is_none()) {
        let code = loop {
            next += 1;
            let code = format!("{PREFIX}{next:05}");
            if taken.insert(code.clone()) {
                break code;
            }
        };
        p.tag = Some(code);
    }

    if input.get("label_only").and_then(Value::as_bool) == Some(true) {
        for p in &pieces {
            let mut v = p.fields();
            v["tag"] = json!(p.tag);
            v["status"] = json!("label_only");
            st::create(ctx, APP, "tag", &st::rec(v), &[]).await?;
        }
        let codes: Vec<&str> = pieces.iter().filter_map(|p| p.tag.as_deref()).collect();
        return Ok(json!({ "id": "", "number": "", "tags": codes }));
    }

    let wage = match input.get("supplier_wage_minor") {
        None | Some(Value::Null) => 0,
        Some(_) => in_minor(input, "supplier_wage_minor")
            .filter(|w| *w >= 0)
            .ok_or_else(|| field_err("supplier_wage_minor", "validation", "bad amount"))?,
    };
    if wage > 0 && supplier.is_none() {
        return Err(field_err(
            "supplier_wage_minor",
            "gold.tag.wage_needs_supplier",
            "choose the supplier the wage is owed to",
        ));
    }

    let books = ensure_books(ctx).await?;
    let pur = purity(ctx).await?;
    let weight: i128 = pieces.iter().map(|p| p.weight_mg).sum();
    let fine: i128 = pieces.iter().map(|p| pur.fine(p.weight_mg, p.karat)).sum();
    if fine <= 0 {
        return Err(field_err(
            "rows",
            "gold.tag.weight_positive",
            "the weight is too small",
        ));
    }
    let codes: Vec<&str> = pieces.iter().filter_map(|p| p.tag.as_deref()).collect();
    let date = today(ctx).await?;
    let rec = json!({
        "date": date,
        "party": supplier.map(|p| p.to_string()),
        "count": pieces.len(),
        "weight_mg": st::minor_json(weight),
        "fine_mg": st::minor_json(fine),
        "wage_minor": st::minor_json(wage),
        "rows": { "tags": codes },
        "note": in_str(input, "note"),
        "state": "draft",
    });
    // pieces without a supplier are what the shop already had
    let mut lines = metal_lines(fine, supplier, "gold_opening");
    if let Some(pid) = supplier
        && wage > 0
    {
        let base = books.base.as_str();
        lines.push(LineDraft::dr(key("gold_making_cost"), base, wage));
        lines.push(LineDraft::cr(key("ap"), base, wage).party(pid));
    }
    let mut res = post_doc(
        ctx,
        &INTAKE,
        rec,
        "gold_intake",
        "journal",
        &date,
        format!("Gold tag intake {} g", grams(weight)),
        lines,
    )
    .await?;
    for p in &pieces {
        let mut v = p.fields();
        v["tag"] = json!(p.tag);
        v["status"] = json!("in_stock");
        v["supplier"] = json!(supplier.map(|p| p.to_string()));
        st::create(ctx, APP, "tag", &st::rec(v), &[]).await?;
    }
    if let Some(o) = res.as_object_mut() {
        o.insert("tags".into(), json!(codes));
    }
    Ok(res)
}

/// The supplier a piece was bought from, when it came with a supplier intake.
fn tag_supplier(tag: &serde_json::Map<String, Value>) -> Option<Uuid> {
    st::str_of(tag, "supplier").and_then(|s| s.parse().ok())
}

/// `gold.tag.update`: correct a piece that is still in stock. A changed fine weight is posted as a
/// correction of the intake (against the supplier, or opening capital), never as profit or loss.
pub async fn update(ctx: &Ctx, input: &Value) -> Result<Value> {
    sarbast_posting::modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which piece"))?;
    let tag = st::get(ctx, APP, "tag", id).await?;
    if !matches!(
        st::str_of(&tag, "status"),
        Some("in_stock" | "consigned_in" | "label_only")
    ) {
        return Err(field_err(
            "id",
            "gold.tag.not_in_stock",
            "only a piece in stock can be changed",
        ));
    }
    let piece = Piece::read(input, "", force_count(ctx).await?)?;
    let version = st::version_of(&tag);
    let pur = purity(ctx).await?;
    let delta = pur.fine(piece.weight_mg, piece.karat)
        - pur.fine(
            rec_mg(&tag, "weight"),
            st::int_of(&tag, "karat").unwrap_or(0),
        );
    // a label-only piece is not in stock, so its weight moves nothing
    if delta != 0 && st::str_of(&tag, "status") != Some("label_only") {
        ensure_books(ctx).await?;
        post(
            ctx,
            EntryDraft {
                date: today(ctx).await?,
                memo: match in_str(input, "reason") {
                    Some(r) => format!(
                        "Gold tag {} weight correction: {r}",
                        st::str_of(&tag, "tag").unwrap_or("")
                    ),
                    None => format!(
                        "Gold tag {} weight correction",
                        st::str_of(&tag, "tag").unwrap_or("")
                    ),
                },
                source_kind: "gold.tag".into(),
                source_id: id.to_string(),
                purpose: format!("weight_v{version}"),
                number: None,
                lines: metal_lines(delta, tag_supplier(&tag), "gold_opening"),
                ..Default::default()
            },
        )
        .await
        .map_err(|e| {
            if e.code.as_str() == Code::NotFound.as_str() {
                field_err("weight", "validation", "the books are not set up")
            } else {
                e
            }
        })?;
    }
    st::update(ctx, APP, "tag", id, version, &st::rec(piece.fields()), &[]).await?;
    Ok(json!({ "ok": true }))
}

/// `gold.tag.delete`: remove a tag. A label goes at any time; a piece in stock is taken back off
/// the stock account; a sold piece only while the shop is still being set up.
pub async fn delete(ctx: &Ctx, input: &Value) -> Result<Value> {
    sarbast_posting::modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which piece"))?;
    let tag = st::get(ctx, APP, "tag", id).await?;
    let version = st::version_of(&tag);
    match st::str_of(&tag, "status") {
        Some("label_only") => {}
        Some("in_stock") => {
            let set = crate::stone::set_stones(ctx).await?.remove(&id);
            if set.is_some_and(|s| s.values().any(|n| *n > 0)) {
                return Err(field_err(
                    "id",
                    "gold.tag.has_stones",
                    "take the stones out of the piece first",
                ));
            }
            let pur = purity(ctx).await?;
            let fine = pur.fine(
                rec_mg(&tag, "weight"),
                st::int_of(&tag, "karat").unwrap_or(0),
            );
            if fine != 0 {
                ensure_books(ctx).await?;
                post(
                    ctx,
                    EntryDraft {
                        date: today(ctx).await?,
                        memo: format!("Gold tag {} deleted", st::str_of(&tag, "tag").unwrap_or("")),
                        source_kind: "gold.tag".into(),
                        source_id: id.to_string(),
                        purpose: "delete".into(),
                        number: None,
                        lines: metal_lines(-fine, tag_supplier(&tag), "gold_opening"),
                        ..Default::default()
                    },
                )
                .await?;
            }
        }
        Some("sold") => {
            let company = st::list_all(ctx, "setup", "company", None, &[]).await?;
            if company
                .first()
                .is_some_and(|c| st::bool_of(c, "setup_done"))
            {
                return Err(field_err(
                    "id",
                    "gold.tag.sold_delete",
                    "a sold tag can only be deleted during setup",
                ));
            }
        }
        _ => {
            return Err(field_err(
                "id",
                "gold.tag.not_in_stock",
                "only a piece in stock can be deleted",
            ));
        }
    }
    st::delete(ctx, APP, "tag", id, version).await?;
    Ok(json!({ "ok": true }))
}

/// `gold.tag.repair_start {id, note?}`: sends a piece in stock to repair and keeps its weight.
pub async fn repair_start(ctx: &Ctx, input: &Value) -> Result<Value> {
    sarbast_posting::modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which piece"))?;
    let tag = st::get(ctx, APP, "tag", id).await?;
    if st::str_of(&tag, "status") != Some("in_stock") {
        return Err(field_err(
            "id",
            "gold.tag.not_in_stock",
            "only a piece in stock can go to repair",
        ));
    }
    let rec = json!({
        "status": "in_repair",
        "repair_before": grams(rec_mg(&tag, "weight")),
        "repair_note": in_str(input, "note"),
    });
    st::update(
        ctx,
        APP,
        "tag",
        id,
        st::version_of(&tag),
        &st::rec(rec),
        &[],
    )
    .await?;
    Ok(json!({ "ok": true }))
}

/// `gold.tag.repair_finish {id, weight?, note?}`: the piece is back in stock; a changed weight
/// moves the metal in the books.
pub async fn repair_finish(ctx: &Ctx, input: &Value) -> Result<Value> {
    sarbast_posting::modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which piece"))?;
    let tag = st::get(ctx, APP, "tag", id).await?;
    if st::str_of(&tag, "status") != Some("in_repair") {
        return Err(field_err(
            "id",
            "gold.tag.not_in_repair",
            "this piece is not in repair",
        ));
    }
    let before = rec_mg(&tag, "weight");
    let after = match input.get("weight") {
        None | Some(Value::Null) => before,
        Some(w) => mg_of(Some(w))
            .filter(|w| *w > 0)
            .ok_or_else(|| field_err("weight", "validation", "give the weight after repair"))?,
    };
    let version = st::version_of(&tag);
    let karat = st::int_of(&tag, "karat").unwrap_or(0);
    let pur = purity(ctx).await?;
    let delta = pur.fine(after, karat) - pur.fine(before, karat);
    if delta != 0 {
        ensure_books(ctx).await?;
        post(
            ctx,
            EntryDraft {
                date: today(ctx).await?,
                memo: format!(
                    "Gold tag {} weight after repair",
                    st::str_of(&tag, "tag").unwrap_or("")
                ),
                source_kind: "gold.tag".into(),
                source_id: id.to_string(),
                purpose: format!("repair_v{version}"),
                number: None,
                lines: metal_lines(delta, None, "gold_cost_of_sales"),
                ..Default::default()
            },
        )
        .await?;
    }
    let mut rec = json!({ "status": "in_stock", "weight": grams(after) });
    if let Some(note) = in_str(input, "note") {
        rec["repair_note"] = json!(note);
    }
    st::update(ctx, APP, "tag", id, version, &st::rec(rec), &[]).await?;
    Ok(json!({ "ok": true }))
}

/// `gold.tag.set_rfid`: tie an RFID chip to a piece, or untie it with an empty value. A chip is on
/// one held piece at a time; one left on a sold or broken piece moves to the new one.
pub async fn set_rfid(ctx: &Ctx, input: &Value) -> Result<Value> {
    sarbast_posting::modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which piece"))?;
    let rfid = in_str(input, "rfid").map(|r| r.trim().to_uppercase());
    let rfid = rfid.filter(|r| !r.is_empty());
    if rfid.as_ref().is_some_and(|r| r.chars().count() > 64) {
        return Err(field_err("rfid", "validation", "64 characters at most"));
    }
    let tag = st::get(ctx, APP, "tag", id).await?;
    if let Some(code) = &rfid {
        for other in st::list_all(ctx, APP, "tag", None, &[]).await? {
            let same = st::str_of(&other, "rfid") == Some(code.as_str());
            if !same || st::id_of(&other)? == id {
                continue;
            }
            if !matches!(st::str_of(&other, "status"), Some("sold" | "broken")) {
                return Err(field_err(
                    "rfid",
                    "gold.tag.rfid_used",
                    "this chip is already on another piece",
                ));
            }
            st::update(
                ctx,
                APP,
                "tag",
                st::id_of(&other)?,
                st::version_of(&other),
                &st::rec(json!({ "rfid": null })),
                &[],
            )
            .await?;
        }
    }
    st::update(
        ctx,
        APP,
        "tag",
        id,
        st::version_of(&tag),
        &st::rec(json!({ "rfid": rfid })),
        &[],
    )
    .await?;
    Ok(json!({ "ok": true }))
}

/// `gold.tag.batches`: the intake batches, newest first, with totals and the tag codes of each.
pub async fn batches(ctx: &Ctx) -> Result<Value> {
    let recs = st::list_all(ctx, APP, "intake", None, &["-date", "-number"]).await?;
    let ids: Vec<Uuid> = recs
        .iter()
        .filter_map(|r| st::uuid_of(r, "party"))
        .collect();
    let names = crate::common::party_names(ctx, &ids).await?;
    let mut out = Vec::new();
    for r in recs.iter().take(200) {
        out.push(json!({
            "id": st::id_of(r)?,
            "number": st::str_of(r, "number").unwrap_or(""),
            "date": st::str_of(r, "date").unwrap_or(""),
            "party": st::uuid_of(r, "party").and_then(|p| names.get(&p)),
            "state": st::str_of(r, "state").unwrap_or(""),
            "count": st::int_of(r, "count").unwrap_or(0),
            "weight": crate::common::grams(st::minor_of(r, "weight_mg")),
            "fine": crate::common::grams(st::minor_of(r, "fine_mg")),
            "wage_minor": st::minor_json(st::minor_of(r, "wage_minor")),
            "tags": r.get("rows").and_then(|v| v.get("tags")).cloned().unwrap_or_else(|| json!([])),
        }));
    }
    Ok(Value::Array(out))
}

/// `gold.tag.bulk_update`: change one field on many pieces at once (the Tahesab "jewel tools").
/// Money fields (`wage_minor`, `stone_minor`, `cost_minor`) take set / add / sub / add_pct /
/// sub_pct / div; text fields (`colour`, `size`, `maker`, `category`, `name`) take set. Only pieces
/// in stock change (sold, broken and label-only ones never do); `codes` narrows the run, and
/// `dry_run` only counts. Old and new values stay in the audit log of each piece.
pub async fn bulk_update(ctx: &Ctx, input: &Value) -> Result<Value> {
    use rust_decimal::Decimal;
    use rust_decimal::prelude::ToPrimitive;
    use sarbast_posting::Mode;
    use sarbast_posting::num::round_decimal;

    sarbast_posting::modules::require(ctx, "gold").await?;
    let field =
        in_str(input, "field").ok_or_else(|| field_err("field", "required", "which field"))?;
    let op = in_str(input, "op").unwrap_or("set");
    let money = matches!(field, "wage_minor" | "stone_minor" | "cost_minor");
    let text = matches!(field, "colour" | "size" | "maker" | "category" | "name");
    if !money && !text {
        return Err(field_err(
            "field",
            "validation",
            "this field cannot be changed in bulk",
        ));
    }
    if text && op != "set" {
        return Err(field_err("op", "validation", "text fields can only be set"));
    }
    if !matches!(op, "set" | "add" | "sub" | "add_pct" | "sub_pct" | "div") {
        return Err(field_err("op", "validation", "unknown operation"));
    }
    let value = crate::common::dec_of(input.get("value"));
    let text_value = in_str(input, "value").map(|s| s.trim().to_string());
    if money && value.is_none() {
        return Err(field_err("value", "required", "a number"));
    }
    if text && field == "name" && text_value.as_deref().is_none_or(str::is_empty) {
        return Err(field_err("value", "required", "a name"));
    }
    if money && op == "div" && value.is_some_and(|v| v.is_zero()) {
        return Err(field_err("value", "validation", "cannot divide by zero"));
    }
    let dry = input.get("dry_run").and_then(Value::as_bool) == Some(true);
    let only: Option<HashSet<String>> = input.get("codes").and_then(Value::as_array).map(|a| {
        a.iter()
            .filter_map(|c| c.as_str().map(str::to_string))
            .collect()
    });
    let mut changed = 0_i64;
    let mut skipped = 0_i64;
    for t in st::list_all(ctx, APP, "tag", None, &[]).await? {
        if st::str_of(&t, "status") != Some("in_stock") {
            continue;
        }
        if let Some(set) = &only
            && !st::str_of(&t, "tag").is_some_and(|c| set.contains(c))
        {
            continue;
        }
        let patch = if money {
            let old = Decimal::from(st::minor_of(&t, field));
            let v = value.unwrap_or_default();
            let new = match op {
                "set" => v,
                "add" => old + v,
                "sub" => old - v,
                "add_pct" => old + old * v / Decimal::from(100),
                "sub_pct" => old - old * v / Decimal::from(100),
                _ => old / v,
            };
            let new = round_decimal(new, 0, Mode::HalfUp).to_i128().unwrap_or(-1);
            if new < 0 {
                skipped += 1;
                continue;
            }
            if new == st::minor_of(&t, field) {
                continue;
            }
            json!({ field: st::minor_json(new) })
        } else {
            let new = text_value.clone().unwrap_or_default();
            if st::str_of(&t, field).unwrap_or("") == new {
                continue;
            }
            json!({ field: if new.is_empty() { Value::Null } else { json!(new) } })
        };
        changed += 1;
        if !dry {
            st::update(
                ctx,
                APP,
                "tag",
                st::id_of(&t)?,
                st::version_of(&t),
                &st::rec(patch),
                &[],
            )
            .await?;
        }
    }
    Ok(json!({ "ok": true, "changed": changed, "skipped": skipped, "dry_run": dry }))
}
