//! Documents about tagged pieces that post nothing: moving them between showcases or to a person,
//! and counting what is really there against what the books say.

use std::collections::{HashMap, HashSet};

use sarbast_posting::st;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::common::{APP, field_err, in_str, in_uuid, next_number, today};

const MAX_PIECES: usize = 2000;

/// A piece the shop holds: counted and moved.
fn held(status: &str) -> bool {
    matches!(status, "in_stock" | "consigned_in")
}

async fn save(
    ctx: &Ctx,
    kind: &str,
    input: &Value,
    place: Option<&str>,
    rows: Value,
) -> Result<Value> {
    let number = next_number(ctx, &format!("gold_tag_{kind}"), "journal").await?;
    let rec = json!({
        "number": number,
        "date": today(ctx).await?,
        "kind": kind,
        "place": place,
        "person": in_str(input, "person"),
        "rows": rows,
        "note": in_str(input, "note"),
    });
    let made = st::create(ctx, APP, "tag_doc", &st::rec(rec), &[]).await?;
    Ok(json!({ "id": st::id_of(&made)?, "number": number }))
}

/// `gold.tag.move {tag_ids, to?, person?, note?}`; `{id, number}`.
pub async fn move_tags(ctx: &Ctx, input: &Value) -> Result<Value> {
    let to = in_str(input, "to");
    if to.is_none() && in_str(input, "person").is_none() {
        return Err(field_err("to", "required", "give a showcase or a person"));
    }
    let mut seen = HashSet::new();
    let ids: Vec<_> = input
        .get("tag_ids")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|v| in_uuid(&json!({ "id": v }), "id"))
        .filter(|id| seen.insert(*id))
        .collect();
    if ids.is_empty() || ids.len() > MAX_PIECES {
        return Err(field_err("tag_ids", "gold.tag.no_rows", "pick the pieces"));
    }
    // check every piece before the first one changes
    let mut pieces = Vec::with_capacity(ids.len());
    for id in ids {
        let tag = st::get(ctx, APP, "tag", id).await?;
        let status = st::str_of(&tag, "status").unwrap_or("");
        if !held(status) && status != "label_only" {
            return Err(field_err(
                "tag_ids",
                "gold.tag.not_in_stock",
                "this piece is not in stock",
            ));
        }
        pieces.push((id, tag));
    }
    let mut rows = Vec::with_capacity(pieces.len());
    for (id, tag) in pieces {
        rows.push(json!({
            "tag": st::str_of(&tag, "tag").unwrap_or(""),
            "from": st::str_of(&tag, "showcase").unwrap_or(""),
        }));
        if let Some(to) = to {
            let v = st::version_of(&tag);
            st::update(
                ctx,
                APP,
                "tag",
                id,
                v,
                &st::rec(json!({ "showcase": to })),
                &[],
            )
            .await?;
        }
    }
    save(ctx, "move", input, to, Value::Array(rows)).await
}

/// `gold.tag.count {codes, showcase?, note?}`: compares the scanned codes (tag or RFID) with the
/// pieces the books hold there; `{id, number, expected, found, missing, extra}`.
pub async fn count(ctx: &Ctx, input: &Value) -> Result<Value> {
    let place = in_str(input, "showcase");
    let codes: Vec<String> = input
        .get("codes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(|c| c.trim().to_uppercase())
        .filter(|c| !c.is_empty())
        .collect();
    if codes.len() > MAX_PIECES {
        return Err(field_err("codes", "validation", "too many codes"));
    }
    let tags = st::list_all(ctx, APP, "tag", None, &["tag"]).await?;
    let mut by_code: HashMap<String, usize> = HashMap::new();
    for (i, t) in tags.iter().enumerate() {
        if let Some(r) = st::str_of(t, "rfid") {
            by_code.entry(r.to_uppercase()).or_insert(i);
        }
    }
    // the tag code wins over a chip id that happens to be the same
    for (i, t) in tags.iter().enumerate() {
        if let Some(c) = st::str_of(t, "tag") {
            by_code.insert(c.to_uppercase(), i);
        }
    }
    let there = |i: usize| {
        let t = &tags[i];
        held(st::str_of(t, "status").unwrap_or(""))
            && place.is_none_or(|p| st::str_of(t, "showcase") == Some(p))
    };
    let line = |i: usize| {
        let t = &tags[i];
        json!({
            "tag": st::str_of(t, "tag").unwrap_or(""),
            "name": st::str_of(t, "name").unwrap_or(""),
            "showcase": st::str_of(t, "showcase").unwrap_or(""),
            "status": st::str_of(t, "status").unwrap_or(""),
        })
    };
    let mut found = HashSet::new();
    let mut seen_extra = HashSet::new();
    let mut extra = Vec::new();
    for code in &codes {
        match by_code.get(code) {
            Some(&i) if there(i) => {
                found.insert(i);
            }
            Some(&i) => {
                if seen_extra.insert(format!("#{i}")) {
                    extra.push(line(i));
                }
            }
            None => {
                if seen_extra.insert(code.clone()) {
                    extra.push(
                        json!({ "tag": code, "name": "", "showcase": "", "status": "unknown" }),
                    );
                }
            }
        }
    }
    let expected: Vec<usize> = (0..tags.len()).filter(|&i| there(i)).collect();
    let missing: Vec<Value> = expected
        .iter()
        .filter(|i| !found.contains(i))
        .map(|&i| line(i))
        .collect();
    let result = json!({
        "expected": expected.len(),
        "found": found.len(),
        "missing": missing,
        "extra": extra,
    });
    let mut out = save(ctx, "count", input, place, result.clone()).await?;
    if let (Some(o), Value::Object(r)) = (out.as_object_mut(), result) {
        o.extend(r);
    }
    Ok(out)
}

/// `gold.tag.docs {kind}`: the latest movements or counts.
pub async fn docs(ctx: &Ctx, input: &Value) -> Result<Value> {
    let kind = in_str(input, "kind").unwrap_or("move");
    let recs = st::list(
        ctx,
        APP,
        "tag_doc",
        Some(json!({ "kind": kind })),
        &["-date", "-number"],
        20,
    )
    .await?;
    let mut out = Vec::with_capacity(recs.len());
    // documents sealed by a closing are hidden
    for r in recs.iter().filter(|r| !st::bool_of(r, "archived")) {
        let rows = r.get("rows").cloned().unwrap_or(Value::Null);
        let (pieces, missing) = match &rows {
            Value::Array(a) => (a.len(), 0),
            v => (
                v.get("found").and_then(Value::as_u64).unwrap_or(0) as usize,
                v.get("missing")
                    .and_then(Value::as_array)
                    .map_or(0, Vec::len),
            ),
        };
        out.push(json!({
            "id": st::id_of(r)?,
            "number": st::str_of(r, "number").unwrap_or(""),
            "date": st::str_of(r, "date").unwrap_or(""),
            "place": st::str_of(r, "place").unwrap_or(""),
            "person": st::str_of(r, "person").unwrap_or(""),
            "pieces": pieces,
            "missing": missing,
        }));
    }
    Ok(Value::Array(out))
}
