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
        "note": if st::str_of(r, "kind") == Some("redeem") {
            ""
        } else {
            st::str_of(r, "note").unwrap_or("")
        },
        "kind": st::str_of(r, "kind").unwrap_or("adjust"),
        "source": st::str_of(r, "source").unwrap_or(""),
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
/// Points a row counts towards the level: positive earn/adjust rows, minus what a `reverse` row
/// takes back (a returned or cancelled sale). A refund of a spend (positive `reverse`) adds nothing.
fn earned_of(r: &Record) -> i128 {
    let p = i128::from(st::int_of(r, "points").unwrap_or(0));
    match st::str_of(r, "kind").unwrap_or("adjust") {
        "adjust" | "earn" if p > 0 => p,
        "reverse" if p < 0 => p,
        _ => 0,
    }
}
/// Serialises the spenders of one party: the Sotun counter locks a per-party row until the
/// surrounding unit of work commits, so the balance read after it cannot be spent twice.
async fn lock_party(ctx: &Ctx, party: Uuid) -> Result<()> {
    let filter = json!({ "party": { "eq": party.to_string() } });
    let row = match st::find_one(ctx, APP, "club_lock", filter.clone()).await? {
        Some(r) => r,
        None => {
            let rec = st::rec(json!({ "party": party.to_string(), "n": 0 }));
            match st::create(ctx, APP, "club_lock", &rec, &[]).await {
                Ok(r) => r,
                Err(e) if st::is_duplicate(&e) => st::find_one(ctx, APP, "club_lock", filter)
                    .await?
                    .ok_or(e)?,
                Err(e) => return Err(e),
            }
        }
    };
    st::increment(ctx, APP, "club_lock", st::id_of(&row)?, "n", 1).await?;
    Ok(())
}
fn short_of_points() -> sotun_types::Error {
    field_err("points", "validation", "the party has fewer points")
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
    let record = st::rec(json!({
        "party": party.to_string(),
        "date": date_input(ctx, &input).await?,
        "points": points.to_string().parse::<i64>().unwrap_or(0),
        "note": note,
        "kind": "adjust",
    }));
    // lock, check the balance and append in one unit: two spenders cannot both pass the check
    sotun_engine::unit(ctx, async {
        lock_party(ctx, party).await?;
        if balance(&rows_of(ctx, party).await?) + points < 0 {
            return Err(short_of_points());
        }
        st::create(ctx, APP, "party_point", &record, &[]).await?;
        Ok(())
    })
    .await?;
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
/// The whole rule in force.
struct Rule {
    enabled: bool,
    earn_per: i64,
    redeem_per: i64,
    notify: bool,
    levels: Vec<Level>,
}
/// The rule in force: the newest row, or "off" when none was ever saved.
async fn rule_full(ctx: &Ctx) -> Result<Rule> {
    let rows = st::list_all(ctx, APP, "club_rule", None, &["-created_at"]).await?;
    Ok(match rows.first() {
        Some(r) => Rule {
            enabled: st::bool_of(r, "enabled"),
            earn_per: st::int_of(r, "earn_per").unwrap_or(0),
            redeem_per: st::int_of(r, "redeem_per").unwrap_or(0),
            notify: st::bool_of(r, "notify"),
            levels: parse_levels(st::str_of(r, "levels").unwrap_or("")).unwrap_or_default(),
        },
        None => Rule {
            enabled: false,
            earn_per: 0,
            redeem_per: 0,
            notify: false,
            levels: Vec::new(),
        },
    })
}
async fn rule_of(ctx: &Ctx) -> Result<(bool, i64, Vec<Level>)> {
    let r = rule_full(ctx).await?;
    Ok((r.enabled, r.earn_per, r.levels))
}
fn rule_ui(r: &Rule) -> Value {
    json!({
        "enabled": r.enabled,
        "earn_per": r.earn_per.to_string(),
        "redeem_per": r.redeem_per.to_string(),
        "notify": r.notify,
        "levels": levels_ui(&r.levels),
    })
}
/// `sb_party.club.rules` `{}`: the rule in force.
pub async fn rules(ctx: &Ctx, _input: Value) -> Result<Value> {
    Ok(rule_ui(&rule_full(ctx).await?))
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
    let redeem_per = int_str(&input, "redeem_per", "redeem_per")?.unwrap_or(0);
    if !(0..=MAX_MOVE * 1000).contains(&redeem_per) {
        return Err(field_err(
            "redeem_per",
            "validation",
            "give zero or a positive whole number",
        ));
    }
    let rule = Rule {
        enabled,
        earn_per: i64::try_from(earn_per).unwrap_or(0),
        redeem_per: i64::try_from(redeem_per).unwrap_or(0),
        notify: input
            .get("notify")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        levels,
    };
    let record = st::rec(json!({
        "enabled": rule.enabled,
        "earn_per": rule.earn_per,
        "redeem_per": rule.redeem_per,
        "notify": rule.notify,
        "levels": joined,
    }));
    st::create(ctx, APP, "club_rule", &record, &[]).await?;
    Ok(rule_ui(&rule))
}
/// `sb_party.club.status` `{id}`: balance, points earned in all, and the level reached.
pub async fn status(ctx: &Ctx, input: Value) -> Result<Value> {
    let party = id_input(&input)?;
    let rows = rows_of(ctx, party).await?;
    let earned: i128 = rows.iter().map(earned_of).sum::<i128>().max(0);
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
        "date": date_input(ctx, &input).await?,
        "points": i64::try_from(points).unwrap_or(0),
        "note": text(&input, "note").filter(|n| n.chars().count() <= 200),
        "kind": "earn",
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
        e.1 += earned_of(r);
    }
    let mut out: Vec<(String, i128, Option<String>)> = totals
        .into_iter()
        .map(|(id, (bal, earned))| {
            let earned = earned.max(0);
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

// ---- invoice hooks (G3): earn, redeem and reverse, always as new ledger rows ----

async fn insert_row(
    ctx: &Ctx,
    party: Uuid,
    date: &str,
    points: i128,
    note: &str,
    kind: &str,
    source: &str,
) -> Result<()> {
    let record = st::rec(json!({
        "party": party.to_string(),
        "date": date,
        "points": i64::try_from(points).unwrap_or(0),
        "note": note,
        "kind": kind,
        "source": source,
    }));
    st::create(ctx, APP, "party_point", &record, &[]).await?;
    Ok(())
}
async fn source_rows(ctx: &Ctx, party: Uuid, source: &str) -> Result<Vec<Record>> {
    let filter = json!({ "party": { "eq": party.to_string() }, "source": { "eq": source } });
    st::list_all(ctx, APP, "party_point", Some(filter), &["-created_at"]).await
}
/// Money value (minor units) of `points` under the rule; checks the club, the rule and the balance.
pub async fn redeem_value(ctx: &Ctx, party: Uuid, points: i128) -> Result<i128> {
    let rule = rule_full(ctx).await?;
    if !rule.enabled || rule.redeem_per <= 0 {
        return Err(field_err(
            "club_redeem_points",
            "party.club_off",
            "points cannot be used: the club or its point value is off",
        ));
    }
    if points <= 0 || points > MAX_MOVE {
        return Err(field_err(
            "club_redeem_points",
            "validation",
            "give a positive whole number of points",
        ));
    }
    if balance(&rows_of(ctx, party).await?) < points {
        return Err(field_err(
            "club_redeem_points",
            "party.club_points_short",
            "the party has fewer points",
        ));
    }
    Ok(points * i128::from(rule.redeem_per))
}
/// Spend `points` against an invoice (one negative `redeem` row, once per invoice).
pub async fn spend_for_invoice(
    ctx: &Ctx,
    party: Uuid,
    invoice: Uuid,
    date: &str,
    points: i128,
    takes: &[i128],
) -> Result<()> {
    let source = format!("invoice:{invoice}");
    if source_rows(ctx, party, &source)
        .await?
        .iter()
        .any(|r| st::str_of(r, "kind") == Some("redeem"))
    {
        return Ok(());
    }
    let split = takes
        .iter()
        .map(i128::to_string)
        .collect::<Vec<_>>()
        .join(",");
    // lock + re-check + append in one unit: a second spender waits, then sees the lower balance
    sotun_engine::unit(ctx, async {
        lock_party(ctx, party).await?;
        if balance(&rows_of(ctx, party).await?) < points {
            return Err(field_err(
                "club_redeem_points",
                "party.club_points_short",
                "the party has fewer points",
            ));
        }
        insert_row(ctx, party, date, -points, &split, "redeem", &source).await
    })
    .await
}
/// The per-line money split of the points discount an invoice used (empty when none or unknown).
pub async fn redeem_takes(ctx: &Ctx, party: Uuid, invoice: Uuid) -> Result<Vec<i128>> {
    Ok(redeemed(ctx, party, invoice).await?.1)
}

/// The points spent on `invoice` and the discount they took from each of its lines.
pub async fn redeemed(ctx: &Ctx, party: Uuid, invoice: Uuid) -> Result<(i128, Vec<i128>)> {
    let source = format!("invoice:{invoice}");
    let rows = source_rows(ctx, party, &source).await?;
    let Some(row) = rows
        .iter()
        .find(|r| st::str_of(r, "kind") == Some("redeem"))
    else {
        return Ok((0, Vec::new()));
    };
    let takes = st::str_of(row, "note")
        .unwrap_or("")
        .split(',')
        .filter_map(|p| p.trim().parse::<i128>().ok())
        .collect();
    let points = -i128::from(st::int_of(row, "points").unwrap_or(0));
    Ok((points, takes))
}
/// Earn the points a posted sale is worth (net of any points discount); once per invoice.
/// Returns the points earned. A text notice goes out through the fake provider when `notify` is on.
pub async fn award_for_invoice(
    ctx: &Ctx,
    party: Uuid,
    invoice: Uuid,
    date: &str,
    net_minor: i128,
) -> Result<i128> {
    let rule = rule_full(ctx).await?;
    if !rule.enabled || rule.earn_per <= 0 || net_minor <= 0 {
        return Ok(0);
    }
    let source = format!("invoice:{invoice}");
    if source_rows(ctx, party, &source)
        .await?
        .iter()
        .any(|r| st::str_of(r, "kind") == Some("earn"))
    {
        return Ok(0);
    }
    let points = (net_minor / i128::from(rule.earn_per)).min(MAX_MOVE);
    if points == 0 {
        return Ok(0);
    }
    insert_row(ctx, party, date, points, "", "earn", &source).await?;
    if rule.notify {
        let total = balance(&rows_of(ctx, party).await?);
        let body = format!("You earned {points} club points. Balance: {total}.");
        let _ = crate::smsgw::notify(ctx, party, &body).await;
    }
    Ok(points)
}
/// A posted sale return takes back the points its sale earned, in proportion, once per return.
pub async fn award_for_return(
    ctx: &Ctx,
    party: Uuid,
    original: Uuid,
    returned: Uuid,
    date: &str,
    returned_minor: i128,
    original_minor: i128,
) -> Result<()> {
    if original_minor <= 0 || returned_minor <= 0 {
        return Ok(());
    }
    let osrc = format!("invoice:{original}");
    let earned: i128 = source_rows(ctx, party, &osrc)
        .await?
        .iter()
        .filter(|r| st::str_of(r, "kind") == Some("earn"))
        .map(|r| i128::from(st::int_of(r, "points").unwrap_or(0)))
        .sum();
    if earned == 0 {
        return Ok(());
    }
    let src = format!("return:{original}:{returned}");
    if !source_rows(ctx, party, &src).await?.is_empty() {
        return Ok(());
    }
    let take = (earned * returned_minor / original_minor).min(earned);
    if take > 0 {
        insert_row(ctx, party, date, -take, "", "reverse", &src).await?;
    }
    Ok(())
}
/// Undo every move booked against `source` with one counter row (kind `reverse`); idempotent.
pub async fn reverse_source(ctx: &Ctx, party: Uuid, source: &str, date: &str) -> Result<()> {
    let undo = format!("undo:{source}");
    if !source_rows(ctx, party, &undo).await?.is_empty() {
        return Ok(());
    }
    let net: i128 = source_rows(ctx, party, source)
        .await?
        .iter()
        .map(|r| i128::from(st::int_of(r, "points").unwrap_or(0)))
        .sum();
    if net != 0 {
        insert_row(ctx, party, date, -net, "", "reverse", &undo).await?;
    }
    Ok(())
}
