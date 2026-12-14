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

/// Highest rule size, so a typo cannot make the level list unreadable.
const MAX_LEVELS: usize = 8;
/// One level of the club: reached when a party has earned at least `min_points` points in all.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Level {
    name: String,
    min_points: i64,
}
/// `Silver=500;Gold=2000` to levels sorted by threshold; rejects blanks, doubles and bad numbers.
fn parse_levels(s: &str) -> Result<Vec<Level>> {
    let mut out: Vec<Level> = Vec::new();
    for part in s.split(';').map(str::trim).filter(|p| !p.is_empty()) {
        let (name, pts) = part
            .split_once('=')
            .ok_or_else(|| field_err("levels", "validation", "use name=points;name=points"))?;
        let name = name.trim();
        let min_points = pts
            .trim()
            .parse::<i64>()
            .ok()
            .filter(|p| *p > 0 && i128::from(*p) <= MAX_MOVE)
            .ok_or_else(|| {
                field_err(
                    "levels",
                    "validation",
                    "a level needs a positive whole number",
                )
            })?;
        if name.is_empty() || name.chars().count() > 30 {
            return Err(field_err(
                "levels",
                "validation",
                "a level needs a name of 30 characters at most",
            ));
        }
        if out
            .iter()
            .any(|l| l.name == name || l.min_points == min_points)
        {
            return Err(field_err(
                "levels",
                "validation",
                "level names and thresholds must differ",
            ));
        }
        out.push(Level {
            name: name.to_string(),
            min_points,
        });
    }
    if out.len() > MAX_LEVELS {
        return Err(field_err("levels", "validation", "8 levels at most"));
    }
    out.sort_by_key(|l| l.min_points);
    Ok(out)
}
fn levels_ui(levels: &[Level]) -> Vec<Value> {
    levels
        .iter()
        .map(|l| json!({ "name": l.name, "min_points": l.min_points.to_string() }))
        .collect()
}
/// The rule in force: the newest row, or "off" when none was ever saved.
async fn rule_of(ctx: &Ctx) -> Result<(bool, i64, Vec<Level>)> {
    let rows = st::list_all(ctx, APP, "club_rule", None, &["-created_at"]).await?;
    Ok(match rows.first() {
        Some(r) => (
            st::bool_of(r, "enabled"),
            st::int_of(r, "earn_per").unwrap_or(0),
            parse_levels(st::str_of(r, "levels").unwrap_or("")).unwrap_or_default(),
        ),
        None => (false, 0, Vec::new()),
    })
}
fn rule_ui(enabled: bool, earn_per: i64, levels: &[Level]) -> Value {
    json!({ "enabled": enabled, "earn_per": earn_per.to_string(), "levels": levels_ui(levels) })
}
/// `sb_party.club.rules` `{}`: the rule in force.
pub async fn rules(ctx: &Ctx, _input: Value) -> Result<Value> {
    let (enabled, earn_per, levels) = rule_of(ctx).await?;
    Ok(rule_ui(enabled, earn_per, &levels))
}
/// `sb_party.club.rules_save` `{enabled, earn_per, levels:[{name, min_points}]}`: appends a new rule.
pub async fn rules_save(ctx: &Ctx, input: Value) -> Result<Value> {
    let enabled = input
        .get("enabled")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let earn_per = int_str(&input, "earn_per", "earn_per")?
        .filter(|n| *n > 0 && *n <= MAX_MOVE * 1000)
        .ok_or_else(|| field_err("earn_per", "validation", "give a positive whole number"))?;
    let mut text_levels = Vec::new();
    for l in input
        .get("levels")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let name = text(l, "name").unwrap_or_default();
        let pts = int_str(l, "min_points", "levels")?.unwrap_or(0);
        text_levels.push(format!("{}={}", name.replace([';', '='], " "), pts));
    }
    let joined = text_levels.join(";");
    let levels = parse_levels(&joined)?;
    let record = st::rec(json!({
        "enabled": enabled,
        "earn_per": i64::try_from(earn_per).unwrap_or(0),
        "levels": joined,
    }));
    st::create(ctx, APP, "club_rule", &record, &[]).await?;
    Ok(rule_ui(
        enabled,
        i64::try_from(earn_per).unwrap_or(0),
        &levels,
    ))
}
/// `sb_party.club.status` `{id}`: balance, points earned in all, and the level reached.
pub async fn status(ctx: &Ctx, input: Value) -> Result<Value> {
    let party = id_input(&input)?;
    let rows = rows_of(ctx, party).await?;
    let earned: i128 = rows
        .iter()
        .map(|r| i128::from(st::int_of(r, "points").unwrap_or(0)))
        .filter(|p| *p > 0)
        .sum();
    let (enabled, _, levels) = rule_of(ctx).await?;
    let reached = levels
        .iter()
        .rev()
        .find(|l| i128::from(l.min_points) <= earned);
    let next = levels.iter().find(|l| i128::from(l.min_points) > earned);
    Ok(json!({
        "enabled": enabled,
        "balance": balance(&rows).to_string(),
        "earned": earned.to_string(),
        "level": reached.map(|l| l.name.clone()),
        "next_level": next.map(|l| l.name.clone()),
        "next_at": next.map(|l| l.min_points.to_string()),
    }))
}
/// `sb_party.club.award` `{id, amount_minor, date?, note?}`: earns the points a purchase is worth
/// under the rule in force; nothing is added when the club is off or the amount buys no point.
pub async fn award(ctx: &Ctx, input: Value) -> Result<Value> {
    let party = id_input(&input)?;
    let amount = int_str(&input, "amount_minor", "amount_minor")?
        .filter(|a| *a > 0)
        .ok_or_else(|| field_err("amount_minor", "validation", "give a positive whole number"))?;
    let (enabled, earn_per, _) = rule_of(ctx).await?;
    let points = if enabled && earn_per > 0 {
        amount / i128::from(earn_per)
    } else {
        0
    };
    if points == 0 {
        return Ok(json!({ "awarded": "0" }));
    }
    let points = points.min(MAX_MOVE);
    st::get(ctx, APP, "party", party).await?;
    let record = st::rec(json!({
        "party": party.to_string(),
        "date": date_input(&input)?,
        "points": i64::try_from(points).unwrap_or(0),
        "note": text(&input, "note").filter(|n| n.chars().count() <= 200),
    }));
    st::create(ctx, APP, "party_point", &record, &[]).await?;
    Ok(json!({ "awarded": points.to_string() }))
}
/// `sb_party.club.members` `{}`: every party with points, with balance and level, richest first.
pub async fn members(ctx: &Ctx, _input: Value) -> Result<Value> {
    let rows = st::list_all(ctx, APP, "party_point", None, &["-date"]).await?;
    let (_, _, levels) = rule_of(ctx).await?;
    let mut totals: std::collections::BTreeMap<String, (i128, i128)> =
        std::collections::BTreeMap::new();
    for r in &rows {
        let Some(p) = st::uuid_of(r, "party") else {
            continue;
        };
        let pts = i128::from(st::int_of(r, "points").unwrap_or(0));
        let e = totals.entry(p.to_string()).or_insert((0, 0));
        e.0 += pts;
        if pts > 0 {
            e.1 += pts;
        }
    }
    let mut out: Vec<(String, i128, Option<String>)> = totals
        .into_iter()
        .map(|(id, (bal, earned))| {
            let lvl = levels
                .iter()
                .rev()
                .find(|l| i128::from(l.min_points) <= earned)
                .map(|l| l.name.clone());
            (id, bal, lvl)
        })
        .collect();
    out.sort_by_key(|a| std::cmp::Reverse(a.1));
    Ok(Value::Array(
        out.into_iter()
            .map(|(id, bal, lvl)| json!({ "id": id, "balance": bal.to_string(), "level": lvl }))
            .collect(),
    ))
}
