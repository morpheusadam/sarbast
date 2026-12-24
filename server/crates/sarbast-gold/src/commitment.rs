//! Forward deals and gold commitments (خرید بدون تسویه): a promise to buy or sell metal on a
//! due date at an agreed rate. An off-balance register: nothing posts until the deal is settled
//! by an ordinary voucher or fixing, which the settle step may reference.

use sarbast_posting::{modules, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::{
    APP, base_code, field_err, grams, in_date, in_int, in_minor, in_str, in_uuid, metal_value,
    mg_of, money, party, party_names,
};

const DIRECTIONS: [&str; 2] = ["buy", "sell"];

/// `gold.commitment.save {id?, direction, party_id, weight, karat, rate_minor, due_date, date?,
/// note?}`: opens a commitment or changes one that is still open; `{id}`.
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let direction = in_str(input, "direction").unwrap_or("buy");
    if !DIRECTIONS.contains(&direction) {
        return Err(field_err("direction", "validation", "buy or sell"));
    }
    let pid = st::id_of(
        &party(
            ctx,
            in_uuid(input, "party_id"),
            "party_id",
            "gold.commitment.party_required",
        )
        .await?,
    )?;
    let weight = mg_of(input.get("weight"))
        .filter(|w| (1..=1_000_000_000_000).contains(w))
        .ok_or_else(|| {
            field_err(
                "weight",
                "gold.commitment.weight_positive",
                "the weight must be above zero",
            )
        })?;
    let karat = in_int(input, "karat")
        .filter(|k| (1..=24).contains(k))
        .ok_or_else(|| field_err("karat", "validation", "karat 1 to 24"))?;
    let rate = in_minor(input, "rate_minor")
        .filter(|r| *r > 0)
        .ok_or_else(|| {
            field_err(
                "rate_minor",
                "gold.commitment.rate_positive",
                "the rate must be above zero",
            )
        })?;
    let due = in_date(input, "due_date")?;
    if input.get("due_date").is_none_or(Value::is_null) {
        return Err(field_err(
            "due_date",
            "gold.commitment.due_required",
            "say when it falls due",
        ));
    }
    let date = in_date(input, "date")?;
    // the agreed rate may be told in another currency: freeze the whole deal's base value once
    let books = crate::common::ensure_books(ctx).await?;
    let (unit_uuid, unit_code) = crate::common::pick_unit(ctx, input, &books).await?;
    let (unit_out, fx_out, source_out, base_out) = if unit_uuid == books.base_id {
        (None, None, None, metal_value(weight, rate))
    } else {
        let fz = crate::common::freeze_amount(
            ctx,
            input,
            &books,
            (unit_uuid, unit_code.clone()),
            metal_value(weight, rate),
            &date,
        )
        .await?;
        (Some(unit_code), fz.rate, Some(fz.source), fz.base_minor)
    };
    let rec = json!({
        "date": date,
        "direction": direction,
        "unit": unit_out,
        "fx_rate": fx_out,
        "rate_source": source_out,
        "base_minor": st::minor_json(base_out),
        "party": pid.to_string(),
        "weight_mg": st::minor_json(weight),
        "karat": karat.to_string(),
        "rate_minor": st::minor_json(rate),
        "rate": in_str(input, "rate").filter(|r| sarbast_posting::posting::valid_rate(r)),
        "due_date": due,
        "note": in_str(input, "note"),
    });
    let id = match in_uuid(input, "id") {
        Some(id) => {
            let old = st::get(ctx, APP, "commitment", id).await?;
            if st::str_of(&old, "settled_date").is_some() {
                return Err(field_err(
                    "id",
                    "gold.commitment.settled",
                    "a settled commitment cannot be changed; reopen it first",
                ));
            }
            st::update(
                ctx,
                APP,
                "commitment",
                id,
                st::version_of(&old),
                &st::rec(rec),
                &[],
            )
            .await?;
            id
        }
        None => st::id_of(&st::create(ctx, APP, "commitment", &st::rec(rec), &[]).await?)?,
    };
    Ok(json!({ "id": id }))
}

/// `gold.commitment.settle {id, date?, ref?, undo?}`: the deal was carried out (`ref` names the
/// voucher or fixing that settled it); `undo` reopens it.
pub async fn settle(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which commitment"))?;
    let old = st::get(ctx, APP, "commitment", id).await?;
    let undo = input.get("undo").and_then(Value::as_bool) == Some(true);
    let settled = st::str_of(&old, "settled_date").is_some();
    if undo && !settled {
        return Err(field_err("id", "gold.commitment.open", "it is still open"));
    }
    if !undo && settled {
        return Err(field_err(
            "id",
            "gold.commitment.settled",
            "it is already settled",
        ));
    }
    let patch = if undo {
        json!({ "settled_date": null, "settled_ref": null })
    } else {
        json!({
            "settled_date": in_date(input, "date")?,
            "settled_ref": in_str(input, "ref").map(|r| r.chars().take(80).collect::<String>()),
        })
    };
    st::update(
        ctx,
        APP,
        "commitment",
        id,
        st::version_of(&old),
        &st::rec(patch),
        &[],
    )
    .await?;
    Ok(json!({ "ok": true }))
}

struct Row {
    value: Value,
    open: bool,
    overdue: bool,
    direction: String,
    karat: i64,
    weight_mg: i128,
    /// the deal's value in the base unit (equals `amount` for a base-priced deal)
    base: i128,
}

async fn rows(ctx: &Ctx, as_of: &str) -> Result<Vec<Row>> {
    let recs = st::list_all(ctx, APP, "commitment", None, &["due_date", "-date"]).await?;
    let ids: Vec<Uuid> = recs
        .iter()
        .filter_map(|r| st::uuid_of(r, "party"))
        .collect();
    let names = party_names(ctx, &ids).await?;
    let unit = base_code(ctx).await?;
    let mut out = Vec::with_capacity(recs.len());
    for r in &recs {
        let party = st::uuid_of(r, "party");
        let weight = st::minor_of(r, "weight_mg");
        let rate = st::minor_of(r, "rate_minor");
        let amount = metal_value(weight, rate);
        let own = st::str_of(r, "unit").filter(|u| !u.is_empty());
        let base = if own.is_some() {
            st::minor_of(r, "base_minor")
        } else {
            amount
        };
        let code = own.map_or(unit.as_str(), |u| u);
        let due = st::str_of(r, "due_date")
            .unwrap_or("")
            .chars()
            .take(10)
            .collect::<String>();
        let settled = st::str_of(r, "settled_date").map(|d| d.chars().take(10).collect::<String>());
        let open = settled.is_none();
        let overdue = open && !due.is_empty() && due.as_str() < as_of;
        let direction = st::str_of(r, "direction").unwrap_or("buy").to_string();
        let karat = st::str_of(r, "karat")
            .and_then(|k| k.parse::<i64>().ok())
            .unwrap_or(0);
        out.push(Row {
            value: json!({
                "id": st::id_of(r)?,
                "date": st::str_of(r, "date").unwrap_or("").chars().take(10).collect::<String>(),
                "direction": direction,
                "party_id": party,
                "party": party.and_then(|p| names.get(&p)),
                "weight": grams(weight),
                "karat": karat,
                "rate": money(code, rate),
                // the agreed rate as typed (decimal string), kept beside the integer minor rate
                "rate_decimal": st::str_of(r, "rate"),
                "amount": money(code, amount),
                "base_amount": money(&unit, base),
                "fx_rate": st::str_of(r, "fx_rate"),
                "rate_source": st::str_of(r, "rate_source"),
                "due_date": due,
                "days_to_due": days_between(as_of, &due),
                "overdue": overdue,
                "note": st::str_of(r, "note"),
                "settled_date": settled,
                "settled_ref": st::str_of(r, "settled_ref"),
            }),
            open,
            overdue,
            direction,
            karat,
            weight_mg: weight,
            base,
        });
    }
    Ok(out)
}

/// Whole days from `a` to `b` (both `YYYY-MM-DD`); negative when `b` is earlier.
fn days_between(a: &str, b: &str) -> Option<i64> {
    let day = |s: &str| -> Option<time::Date> {
        let mut p = s.split('-');
        let y = p.next()?.parse::<i32>().ok()?;
        let m = time::Month::try_from(p.next()?.parse::<u8>().ok()?).ok()?;
        let d = p.next()?.parse::<u8>().ok()?;
        time::Date::from_calendar_date(y, m, d).ok()
    };
    Some((day(b)? - day(a)?).whole_days())
}

/// `gold.commitment.list {as_of?}`: open ones first (soonest due first), then settled ones.
pub async fn list(ctx: &Ctx, input: &Value) -> Result<Value> {
    let as_of = in_date(input, "as_of")?;
    let mut all = rows(ctx, &as_of).await?;
    all.sort_by_key(|r| !r.open);
    Ok(Value::Array(all.into_iter().map(|r| r.value).collect()))
}

/// `gold.commitment.report {as_of?}`: what is still promised, by direction and karat, and what is
/// overdue. Amounts are weight times the agreed rate and are not in the books.
pub async fn report(ctx: &Ctx, input: &Value) -> Result<Value> {
    let as_of = in_date(input, "as_of")?;
    let unit = base_code(ctx).await?;
    let all = rows(ctx, &as_of).await?;
    let mut groups: Vec<(String, i64, i128, i128, i64)> = Vec::new();
    let (mut open, mut overdue) = (0_i64, 0_i64);
    for r in all.iter().filter(|r| r.open) {
        open += 1;
        overdue += i64::from(r.overdue);
        match groups
            .iter_mut()
            .find(|g| g.0 == r.direction && g.1 == r.karat)
        {
            Some(g) => {
                g.2 += r.weight_mg;
                g.3 += r.base;
                g.4 += 1;
            }
            None => groups.push((r.direction.clone(), r.karat, r.weight_mg, r.base, 1)),
        }
    }
    groups.sort_by(|a, b| (a.0.as_str(), a.1).cmp(&(b.0.as_str(), b.1)));
    Ok(json!({
        "as_of": as_of,
        "open": open,
        "overdue": overdue,
        "groups": groups.iter().map(|g| json!({
            "direction": g.0,
            "karat": g.1,
            "count": g.4,
            "weight": grams(g.2),
            "amount": money(&unit, g.3),
        })).collect::<Vec<_>>(),
    }))
}
