//! The gold opening document (`sb_gold.opening.post`): the metal the shop starts with (melted or
//! miscellaneous gold in stock, and metal parties owe or are owed), against the opening gold
//! capital account. Tagged pieces are entered with a tag intake without a supplier.

use sarbast_posting::{AccountRef, EntryDraft, LineDraft, post_numbered};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::common::{
    XAU, ensure_books, field_err, in_date, in_int, in_str, in_uuid, mg_of, party, purity,
};

const SOURCE_KIND: &str = "gold.opening";
const MAX_LINES: usize = 200;

/// `sb_gold.opening.post`: `{date?, lines, note?}`; a line is `{weight, karat, note?}` (stock) or
/// also `{party_id, side: owes_us|we_owe}` (a party's metal balance). Answers `{id, number}`.
pub async fn post(ctx: &Ctx, input: &Value) -> Result<Value> {
    sarbast_posting::modules::require(ctx, "gold").await?;
    sotun_engine::unit(ctx, post_in_unit(ctx, input)).await
}

async fn post_in_unit(ctx: &Ctx, input: &Value) -> Result<Value> {
    let items = input
        .get("lines")
        .and_then(Value::as_array)
        .filter(|l| !l.is_empty() && l.len() <= MAX_LINES)
        .ok_or_else(|| field_err("lines", "gold.voucher.no_lines", "1 to 200 lines"))?;
    let date = in_date(input, "date")?;
    ensure_books(ctx).await?;
    let pur = purity(ctx).await?;
    let mut lines = Vec::with_capacity(items.len() + 1);
    // fine mg debit minus credit of the lines so far
    let mut net = 0i128;
    for (i, v) in items.iter().enumerate() {
        let at = |k: &str| format!("lines.{i}.{k}");
        let weight_err = || {
            field_err(
                &at("weight"),
                "gold.voucher.weight_positive",
                "the weight must be above zero",
            )
        };
        let weight = mg_of(v.get("weight"))
            .filter(|w| *w > 0)
            .ok_or_else(weight_err)?;
        let karat = in_int(v, "karat")
            .filter(|k| (1..=24).contains(k))
            .ok_or_else(|| field_err(&at("karat"), "validation", "karat is 1 to 24"))?;
        let fine = pur.fine(weight, karat);
        if fine <= 0 {
            return Err(weight_err());
        }
        let owner = match in_uuid(v, "party_id") {
            Some(id) => {
                party(
                    ctx,
                    Some(id),
                    &at("party_id"),
                    "gold.voucher.party_required",
                )
                .await?;
                Some(id)
            }
            None => None,
        };
        let line = match (owner, in_str(v, "side")) {
            (None, _) => {
                net += fine;
                LineDraft::dr(AccountRef::key("gold_stock"), XAU, fine)
            }
            (Some(p), Some("owes_us")) => {
                net += fine;
                LineDraft::dr(AccountRef::key("gold_party"), XAU, fine).party(p)
            }
            (Some(p), Some("we_owe")) => {
                net -= fine;
                LineDraft::cr(AccountRef::key("gold_party"), XAU, fine).party(p)
            }
            _ => return Err(field_err(&at("side"), "validation", "owes_us or we_owe")),
        };
        let line = line.with_base(0);
        lines.push(match in_str(v, "note") {
            Some(n) => line.memo(n),
            None => line,
        });
    }
    let capital = AccountRef::key("gold_opening");
    if net > 0 {
        lines.push(LineDraft::cr(capital, XAU, net).with_base(0));
    } else if net < 0 {
        lines.push(LineDraft::dr(capital, XAU, -net).with_base(0));
    }
    let key = ctx.idempotency_key.clone().unwrap_or_default();
    let (source_kind, source_id) = if key.is_empty() {
        (String::new(), String::new())
    } else {
        (SOURCE_KIND.to_string(), key)
    };
    let entry = post_numbered(
        ctx,
        EntryDraft {
            date,
            memo: in_str(input, "note")
                .unwrap_or("Gold opening document")
                .to_string(),
            source_kind,
            source_id,
            purpose: "opening".into(),
            number: None,
            lines,
        },
        "journal",
    )
    .await?;
    Ok(json!({ "id": entry.id, "number": entry.number.unwrap_or_default() }))
}
