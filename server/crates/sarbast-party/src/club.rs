//! Customer club: an append-only points ledger per party (TP-025).
//! Positive rows earn points, negative rows spend them; a mistake is fixed by a counter row.
use crate::util::{date_input, date_part, field_err, int_str, text};
use sarbast_posting::st;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;
const APP: &str = "party";
/// Largest single move, so a typo cannot overflow the balance.
const MAX_MOVE: i128 = 1_000_000_000;
fn id_input(input: &Value) -> Result<Uuid> {
    text(input, "id")
        .and_then(|s| Uuid::parse_str(&s).ok())
        .ok_or_else(|| field_err("id", "validation", "an id is required"))
}
fn row_ui(r: &Record) -> Value {
    json!({
        "id": st::id_of(r).map(|u| u.to_string()).unwrap_or_default(),
        "date": date_part(r, "date"),
        "points": st::int_of(r, "points").unwrap_or(0).to_string(),
        "note": st::str_of(r, "note").unwrap_or(""),
    })
}
async fn rows_of(ctx: &Ctx, party: Uuid) -> Result<Vec<Record>> {
    let filter = json!({ "party": { "eq": party.to_string() } });
    st::list_all(
        ctx,
        APP,
        "party_point",
        Some(filter),
        &["-date", "-created_at"],
    )
    .await
}
fn balance(rows: &[Record]) -> i128 {
    rows.iter()
        .map(|r| i128::from(st::int_of(r, "points").unwrap_or(0)))
        .sum()
}
fn view(rows: &[Record]) -> Value {
    json!({
        "balance": balance(rows).to_string(),
        "rows": rows.iter().map(row_ui).collect::<Vec<_>>(),
    })
}
/// `sb_party.club.points` `{id}`: the balance and the moves of one party, newest first.
pub async fn points(ctx: &Ctx, input: Value) -> Result<Value> {
    let party = id_input(&input)?;
    Ok(view(&rows_of(ctx, party).await?))
}
/// `sb_party.club.add_points` `{id, points, date?, note?}`: earn (positive) or spend (negative).
pub async fn add_points(ctx: &Ctx, input: Value) -> Result<Value> {
    let party = id_input(&input)?;
    let points = int_str(&input, "points", "points")?
        .filter(|p| *p != 0)
        .ok_or_else(|| {
            field_err(
                "points",
                "validation",
                "give a whole number other than zero",
            )
        })?;
    if points.abs() > MAX_MOVE {
        return Err(field_err("points", "validation", "the number is too large"));
    }
    let note = text(&input, "note");
    if note.as_ref().is_some_and(|n| n.chars().count() > 200) {
        return Err(field_err("note", "validation", "200 characters at most"));
    }
    st::get(ctx, APP, "party", party).await?;
    let before = rows_of(ctx, party).await?;
    if balance(&before) + points < 0 {
        return Err(field_err(
            "points",
            "validation",
            "the party has fewer points",
        ));
    }
    let record = st::rec(json!({
        "party": party.to_string(),
        "date": date_input(&input)?,
        "points": points.to_string().parse::<i64>().unwrap_or(0),
        "note": note,
    }));
    st::create(ctx, APP, "party_point", &record, &[]).await?;
    Ok(view(&rows_of(ctx, party).await?))
}
