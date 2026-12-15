//! The gold item master (SB-59, exam row 20): one catalogue of gold goods (untagged, tagged, coin,
//! ingot) with karat, weight, wage and stone defaults. Tags, coins and tag intake carry the item
//! `code`; the item itself holds no stock and posts nothing, so existing books and tags stay as
//! they were. Items are never deleted, only switched off.

use std::collections::{BTreeMap, HashSet};

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::{
    APP, base_code, field_err, grams, in_int, in_minor, in_str, in_uuid, mg_of, money, purity,
    rec_mg,
};
use sarbast_posting::{modules, st};

type Rec = serde_json::Map<String, Value>;

const FORMS: [&str; 4] = ["untagged", "tagged", "coin", "ingot"];

fn text(input: &Value, k: &str, max: usize) -> Result<Option<String>> {
    match in_str(input, k) {
        Some(t) if t.chars().count() > max => Err(field_err(
            k,
            "validation",
            &format!("{max} characters at most"),
        )),
        t => Ok(t.map(str::to_string)),
    }
}

fn milli(input: &Value, k: &str) -> Result<i128> {
    match input.get(k) {
        None | Some(Value::Null) => Ok(0),
        Some(Value::String(s)) if s.trim().is_empty() => Ok(0),
        x => mg_of(x)
            .filter(|n| *n >= 0)
            .ok_or_else(|| field_err(k, "validation", "bad number")),
    }
}

fn minor(input: &Value, k: &str) -> Result<i128> {
    in_minor(input, k)
        .filter(|a| *a >= 0)
        .ok_or_else(|| field_err(k, "validation", "bad amount"))
}

/// A coin purity typed per mille for a karat (`22` is `916.7`).
fn per_mille(bp: i128) -> String {
    format!("{}.{}", bp / 10, bp % 10)
}

pub(crate) async fn by_code(ctx: &Ctx, code: &str) -> Result<Option<Rec>> {
    st::find_one(ctx, APP, "item", json!({ "code": code })).await
}

/// `gold.item.save {id?, code, name, form, karat, weight, ...}`: adds or changes an item;
/// `{id, code}`. A coin or ingot without `coin_id` makes its catalogue coin (weight and karat
/// needed); with one it links the existing coin. The code cannot change once made, because tags
/// and coins carry it.
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let name = in_str(input, "name")
        .filter(|n| n.chars().count() <= 200)
        .ok_or_else(|| field_err("name", "gold.item.name_required", "name the item"))?;
    let form = match in_str(input, "form") {
        Some(f) if FORMS.contains(&f) => f,
        None => "tagged",
        Some(_) => {
            return Err(field_err(
                "form",
                "validation",
                "untagged, tagged, coin or ingot",
            ));
        }
    };
    let metal = match in_str(input, "metal") {
        Some(m @ ("gold" | "platinum" | "silver")) => m,
        None => "gold",
        Some(_) => {
            return Err(field_err("metal", "validation", "gold, platinum or silver"));
        }
    };
    let karat = match input.get("karat") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if s.trim().is_empty() => None,
        _ => Some(
            in_int(input, "karat")
                .filter(|k| (1..=24).contains(k))
                .ok_or_else(|| field_err("karat", "validation", "karat is 1 to 24"))?,
        ),
    };
    let linked_coin = in_uuid(input, "coin_id");
    let new_coin = matches!(form, "coin" | "ingot") && linked_coin.is_none();
    if karat.is_none() && (matches!(form, "untagged" | "tagged") || new_coin) {
        return Err(field_err("karat", "validation", "karat is 1 to 24"));
    }
    let weight_mg = milli(input, "weight")?;
    if new_coin && weight_mg <= 0 {
        return Err(field_err(
            "weight",
            "gold.coin.weight",
            "the weight must be above zero",
        ));
    }
    let unit = match in_str(input, "unit") {
        Some(u @ ("gram" | "piece")) => u,
        None => "piece",
        Some(_) => return Err(field_err("unit", "validation", "gram or piece")),
    };
    let wage_mode = match in_str(input, "wage_mode") {
        Some(m @ ("per_gram" | "fixed" | "percent")) => m,
        None => "fixed",
        Some(_) => {
            return Err(field_err(
                "wage_mode",
                "validation",
                "per_gram, fixed or percent",
            ));
        }
    };
    let barcode = text(input, "barcode", 60)?;
    let mut rec = json!({
        "name": name,
        "note": text(input, "note", 300)?,
        "form": form,
        "metal": metal,
        "group": text(input, "group", 100)?,
        "karat": karat,
        "weight": grams(weight_mg),
        "unit": unit,
        "wage_mode": wage_mode,
        "wage_minor": st::minor_json(minor(input, "wage_minor")?),
        "wage_percent": grams(milli(input, "wage_percent")?),
        "stone_kind": text(input, "stone_kind", 100)?,
        "stone_weight": grams(milli(input, "stone_weight")?),
        "stone_minor": st::minor_json(minor(input, "stone_minor")?),
        "maker": text(input, "maker", 100)?,
        "colour": text(input, "colour", 100)?,
        "size": text(input, "size", 100)?,
        "tax_code": text(input, "tax_code", 40)?,
        "barcode": barcode,
        "active": input.get("active").and_then(Value::as_bool).unwrap_or(true),
    });
    if let Some(b) = &barcode {
        let items = st::list_all(ctx, APP, "item", Some(json!({ "barcode": b })), &[]).await?;
        let me = in_uuid(input, "id");
        if items
            .iter()
            .any(|i| st::id_of(i).ok() != me && st::str_of(i, "barcode") == Some(b.as_str()))
        {
            return Err(field_err(
                "barcode",
                "gold.item.barcode_duplicate",
                "this barcode belongs to another item",
            ));
        }
    }

    let existing = match in_uuid(input, "id") {
        Some(id) => Some(st::get(ctx, APP, "item", id).await?),
        None => None,
    };
    let code = match &existing {
        Some(old) => {
            let code = st::str_of(old, "code").unwrap_or("").to_string();
            if in_str(input, "code").is_some_and(|c| c != code) {
                return Err(field_err(
                    "code",
                    "gold.item.code_locked",
                    "the code cannot change once the item is made",
                ));
            }
            code
        }
        None => {
            let code = in_str(input, "code")
                .filter(|c| c.chars().count() <= 40)
                .ok_or_else(|| field_err("code", "gold.item.code_required", "give a code"))?
                .to_string();
            if by_code(ctx, &code).await?.is_some() {
                return Err(field_err(
                    "code",
                    "gold.item.code_duplicate",
                    "this code is already used",
                ));
            }
            code
        }
    };

    // the catalogue coin: made here or linked, and told the code of its item
    let mut coin_id = linked_coin.or_else(|| {
        existing
            .as_ref()
            .and_then(|o| st::str_of(o, "coin_id")?.parse().ok())
    });
    if matches!(form, "coin" | "ingot") {
        match coin_id {
            Some(cid) => {
                let coin = st::get(ctx, APP, "coin", cid).await?;
                if st::str_of(&coin, "item_code").is_some_and(|c| c != code) {
                    return Err(field_err(
                        "coin_id",
                        "gold.item.coin_linked",
                        "this coin belongs to another item",
                    ));
                }
            }
            None => {
                let bp = purity(ctx).await?.bp(karat.unwrap_or(24));
                let made = crate::coin::save(
                    ctx,
                    &json!({
                        "name": name,
                        "weight": grams(weight_mg),
                        "purity": per_mille(bp),
                        "hidden": !rec["active"].as_bool().unwrap_or(true),
                    }),
                )
                .await?;
                coin_id = in_uuid(&made, "id");
            }
        }
    } else {
        coin_id = None;
    }
    rec["coin_id"] = json!(coin_id.map(|c| c.to_string()));

    let id = match &existing {
        Some(old) => {
            let id = st::id_of(old)?;
            st::update(
                ctx,
                APP,
                "item",
                id,
                st::version_of(old),
                &st::rec(rec),
                &[],
            )
            .await?;
            id
        }
        None => {
            rec["code"] = json!(code);
            st::id_of(&st::create(ctx, APP, "item", &st::rec(rec), &[]).await?)?
        }
    };
    if let Some(cid) = coin_id {
        let coin = st::get(ctx, APP, "coin", cid).await?;
        if st::str_of(&coin, "item_code") != Some(code.as_str()) {
            st::update(
                ctx,
                APP,
                "coin",
                cid,
                st::version_of(&coin),
                &st::rec(json!({ "item_code": code })),
                &[],
            )
            .await?;
        }
    }
    Ok(json!({ "id": id, "code": code }))
}

/// `gold.item.set_active {id, active}`: an item is switched off, never deleted.
pub async fn set_active(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which item"))?;
    let active = input
        .get("active")
        .and_then(Value::as_bool)
        .ok_or_else(|| field_err("active", "required", "on or off"))?;
    let old = st::get(ctx, APP, "item", id).await?;
    st::update(
        ctx,
        APP,
        "item",
        id,
        st::version_of(&old),
        &st::rec(json!({ "active": active })),
        &[],
    )
    .await?;
    Ok(json!({ "id": id, "active": active }))
}

/// `gold.item.list`: every item with the pieces of it on hand, plus how many tags and coins still
/// have no item (what `gold.item.migrate` would link).
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let unit = base_code(ctx).await?;
    let items = st::list_all(ctx, APP, "item", None, &["code"]).await?;
    let tags = st::list_all(ctx, APP, "tag", None, &[]).await?;
    let coins = st::list_all(ctx, APP, "coin", None, &[]).await?;
    // code -> (tags on hand, mg on hand, tags ever)
    let mut held: BTreeMap<&str, (i64, i128, i64)> = BTreeMap::new();
    let mut loose_tags = 0;
    for t in &tags {
        match st::str_of(t, "item_code") {
            Some(c) => {
                let e = held.entry(c).or_default();
                e.2 += 1;
                if crate::stock::on_hand(st::str_of(t, "status")) {
                    e.0 += 1;
                    e.1 += rec_mg(t, "weight");
                }
            }
            None => loose_tags += 1,
        }
    }
    let loose_coins = coins
        .iter()
        .filter(|c| st::str_of(c, "item_code").is_none())
        .count();
    let rows: Vec<Value> = items
        .iter()
        .map(|i| {
            let code = st::str_of(i, "code").unwrap_or("");
            let h = held.get(code).copied().unwrap_or_default();
            json!({
                "id": st::id_of(i).map(|x| x.to_string()).unwrap_or_default(),
                "code": code,
                "name": st::str_of(i, "name").unwrap_or(""),
                "note": st::str_of(i, "note").unwrap_or(""),
                "form": st::str_of(i, "form").unwrap_or("tagged"),
                "metal": st::str_of(i, "metal").unwrap_or("gold"),
                "group": st::str_of(i, "group").unwrap_or(""),
                "karat": st::int_of(i, "karat"),
                "weight": grams(rec_mg(i, "weight")),
                "unit": st::str_of(i, "unit").unwrap_or("piece"),
                "wage_mode": st::str_of(i, "wage_mode").unwrap_or("fixed"),
                "wage": money(&unit, st::minor_of(i, "wage_minor")),
                "wage_percent": grams(rec_mg(i, "wage_percent")),
                "stone_kind": st::str_of(i, "stone_kind").unwrap_or(""),
                "stone_weight": grams(rec_mg(i, "stone_weight")),
                "stone": money(&unit, st::minor_of(i, "stone_minor")),
                "maker": st::str_of(i, "maker").unwrap_or(""),
                "colour": st::str_of(i, "colour").unwrap_or(""),
                "size": st::str_of(i, "size").unwrap_or(""),
                "tax_code": st::str_of(i, "tax_code").unwrap_or(""),
                "barcode": st::str_of(i, "barcode").unwrap_or(""),
                "coin_id": st::str_of(i, "coin_id"),
                "has_photo": i.get("photo").is_some_and(|v| !v.is_null()),
                "active": st::bool_of(i, "active"),
                "on_hand": h.0,
                "on_hand_weight": grams(h.1),
                "tags": h.2,
            })
        })
        .collect();
    Ok(json!({ "items": rows, "unlinked": { "tags": loose_tags, "coins": loose_coins } }))
}

/// `gold.item.link_tags {item_code, tag_ids}`: points existing tags (a label-only piece
/// included) at an item. Nothing posts: only the link changes.
pub async fn link_tags(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let code = in_str(input, "item_code")
        .ok_or_else(|| field_err("item_code", "required", "which item"))?;
    if by_code(ctx, code).await?.is_none() {
        return Err(field_err("item_code", "gold.item.unknown", "no such item"));
    }
    let ids: Vec<Uuid> = input
        .get("tag_ids")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|v| v.as_str()?.parse().ok()).collect())
        .unwrap_or_default();
    if ids.is_empty() || ids.len() > 500 {
        return Err(field_err("tag_ids", "validation", "1 to 500 tags"));
    }
    let mut changed = 0;
    for id in ids {
        let tag = st::get(ctx, APP, "tag", id).await?;
        if st::str_of(&tag, "item_code") != Some(code) {
            st::update(
                ctx,
                APP,
                "tag",
                id,
                st::version_of(&tag),
                &st::rec(json!({ "item_code": code })),
                &[],
            )
            .await?;
            changed += 1;
        }
    }
    Ok(json!({ "changed": changed }))
}

fn next_code(taken: &mut HashSet<String>, prefix: &str, seq: &mut u64) -> String {
    loop {
        *seq += 1;
        let code = format!("{prefix}{:04}", *seq);
        if taken.insert(code.clone()) {
            return code;
        }
    }
}

/// `gold.item.migrate`: makes an item for every tag design (base code, else name, and karat) and
/// every coin that has none, and links them. Safe to run again: linked ones are skipped, nothing
/// is posted and no field of a tag or coin other than `item_code` changes.
pub async fn migrate(ctx: &Ctx) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let items = st::list_all(ctx, APP, "item", None, &[]).await?;
    let mut taken: HashSet<String> = items
        .iter()
        .filter_map(|i| st::str_of(i, "code").map(str::to_string))
        .collect();
    let mut seq_g = 0;
    let mut seq_c = 0;
    for c in &taken {
        if let Some(n) = c.strip_prefix("G-").and_then(|n| n.parse::<u64>().ok()) {
            seq_g = seq_g.max(n);
        }
        if let Some(n) = c.strip_prefix("C-").and_then(|n| n.parse::<u64>().ok()) {
            seq_c = seq_c.max(n);
        }
    }

    // tags: one item per (base code or name, karat)
    let tags = st::list_all(ctx, APP, "tag", None, &["tag"]).await?;
    let mut groups: BTreeMap<(String, i64), Vec<&Rec>> = BTreeMap::new();
    for t in tags.iter().filter(|t| st::str_of(t, "item_code").is_none()) {
        let key = st::str_of(t, "base_code")
            .filter(|b| !b.is_empty())
            .or_else(|| st::str_of(t, "name"))
            .unwrap_or("")
            .to_string();
        groups
            .entry((key, st::int_of(t, "karat").unwrap_or(0)))
            .or_default()
            .push(t);
    }
    let mut made = 0;
    let mut tags_linked = 0;
    for ((key, karat), members) in &groups {
        let first = members[0];
        let base = st::str_of(first, "base_code").is_some_and(|b| !b.is_empty());
        let wanted = format!("{key}-{karat}");
        let code = if base && key.chars().count() <= 40 && taken.insert(key.clone()) {
            key.clone()
        } else if base && wanted.chars().count() <= 40 && taken.insert(wanted.clone()) {
            wanted
        } else {
            next_code(&mut taken, "G-", &mut seq_g)
        };
        let weights: HashSet<i128> = members.iter().map(|m| rec_mg(m, "weight")).collect();
        let weight = if weights.len() == 1 {
            rec_mg(first, "weight")
        } else {
            0
        };
        let mut rec = json!({
            "code": code,
            "name": st::str_of(first, "name").unwrap_or(&code),
            "form": "tagged",
            "metal": "gold",
            "group": st::str_of(first, "category"),
            "unit": "piece",
            "weight": grams(weight),
            "wage_mode": st::str_of(first, "wage_mode").unwrap_or("fixed"),
            "wage_minor": st::minor_json(st::minor_of(first, "wage_minor")),
            "wage_percent": grams(rec_mg(first, "wage_percent")),
            "stone_weight": grams(rec_mg(first, "stone_weight")),
            "stone_minor": st::minor_json(st::minor_of(first, "stone_minor")),
            "maker": st::str_of(first, "maker"),
            "colour": st::str_of(first, "colour"),
            "size": st::str_of(first, "size"),
            "active": true,
        });
        if (1..=24).contains(karat) {
            rec["karat"] = json!(karat);
        }
        st::create(ctx, APP, "item", &st::rec(rec), &[]).await?;
        made += 1;
        for m in members {
            st::update(
                ctx,
                APP,
                "tag",
                st::id_of(m)?,
                st::version_of(m),
                &st::rec(json!({ "item_code": code })),
                &[],
            )
            .await?;
            tags_linked += 1;
        }
    }

    // coins: one item per coin or bar
    let basis = purity(ctx).await?.basis;
    let coins = st::list_all(ctx, APP, "coin", None, &["name"]).await?;
    let mut coins_linked = 0;
    for c in coins
        .iter()
        .filter(|c| st::str_of(c, "item_code").is_none())
    {
        let code = next_code(&mut taken, "C-", &mut seq_c);
        let bp = i128::from(st::int_of(c, "purity_bp").unwrap_or(0));
        let karat = ((bp * 24 + basis / 2) / basis.max(1)).clamp(1, 24);
        let rec = json!({
            "code": code,
            "name": st::str_of(c, "name").unwrap_or(&code),
            "form": "coin",
            "metal": "gold",
            "karat": karat,
            "unit": "piece",
            "weight": grams(st::minor_of(c, "weight_mg")),
            "coin_id": st::id_of(c)?.to_string(),
            "active": !st::bool_of(c, "hidden"),
        });
        st::create(ctx, APP, "item", &st::rec(rec), &[]).await?;
        made += 1;
        st::update(
            ctx,
            APP,
            "coin",
            st::id_of(c)?,
            st::version_of(c),
            &st::rec(json!({ "item_code": code })),
            &[],
        )
        .await?;
        coins_linked += 1;
    }
    Ok(json!({ "items": made, "tags": tags_linked, "coins": coins_linked }))
}

/// Tag intake: a row that names an `item_code` takes the item's name, karat, weight, wage, stone,
/// maker, colour and size where the row leaves them out (the item group becomes the category).
/// Only an active `tagged` item can be used; anything the row states itself wins.
pub async fn fill_row(ctx: &Ctx, row: &Value, at: &str) -> Result<Value> {
    let Some(code) = in_str(row, "item_code") else {
        return Ok(row.clone());
    };
    let item = match by_code(ctx, code).await? {
        Some(i) if st::bool_of(&i, "active") => i,
        _ => {
            return Err(field_err(
                &format!("{at}item_code"),
                "gold.item.unknown",
                "no such active item",
            ));
        }
    };
    if st::str_of(&item, "form").unwrap_or("tagged") != "tagged" {
        return Err(field_err(
            &format!("{at}item_code"),
            "gold.item.not_taggable",
            "only a tagged item can be tagged",
        ));
    }
    let mut out = row.clone();
    let Some(o) = out.as_object_mut() else {
        return Ok(out);
    };
    let empty = |o: &serde_json::Map<String, Value>, k: &str| {
        matches!(o.get(k), None | Some(Value::Null))
            || o.get(k)
                .and_then(Value::as_str)
                .is_some_and(|s| s.trim().is_empty())
    };
    for k in [
        "name",
        "karat",
        "weight",
        "wage_mode",
        "wage_minor",
        "wage_percent",
        "stone_weight",
        "stone_minor",
        "maker",
        "colour",
        "size",
    ] {
        if empty(o, k)
            && let Some(v) = item.get(k).filter(|v| !v.is_null())
        {
            o.insert(k.to_string(), v.clone());
        }
    }
    if empty(o, "category")
        && let Some(g) = st::str_of(&item, "group").filter(|g| !g.is_empty())
    {
        o.insert("category".into(), json!(g));
    }
    Ok(out)
}
