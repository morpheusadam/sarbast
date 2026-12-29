//! Party profile and CRM fields (TP-264, TP-274, TP-275) and the contact log (TP-276).

use rust_decimal::Decimal;
use sarbast_posting::st;
use serde_json::{Map, Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::util::{date_input, date_part, field_err, text};

const APP: &str = "party";

/// Free text fields with their longest length.
const TEXTS: [(&str, usize); 22] = [
    ("email", 120),
    ("postal_code", 20),
    ("reg_no", 60),
    ("fax", 40),
    ("card_no", 40),
    ("referrer", 100),
    ("how_found", 100),
    ("education", 100),
    ("telegram_id", 64),
    ("father_name", 100),
    ("id_card_no", 40),
    ("national_id", 40),
    ("spouse_name", 100),
    ("spouse_job", 100),
    ("spouse_mobile", 40),
    ("job", 100),
    ("referrer_code", 60),
    ("economic_no", 60),
    ("address2", 300),
    ("notes_more", 1000),
    ("notes_secret", 1000),
    ("currency2", 10),
];
const DATES: [&str; 4] = [
    "birth_date",
    "wedding_date",
    "open_date",
    "spouse_birth_date",
];
const CATEGORIES: [&str; 2] = ["cash_buyer", "stone_dealer"];
const METALS: [&str; 3] = ["gold", "silver", "platinum"];
const ALL: [&str; 35] = [
    "honorific",
    "email",
    "postal_code",
    "reg_no",
    "fax",
    "card_no",
    "referrer",
    "how_found",
    "education",
    "birth_date",
    "wedding_date",
    "satisfaction",
    "discount_percent",
    "category",
    "return_days",
    "doc_start",
    "default_metal",
    "telegram_id",
    "father_name",
    "id_card_no",
    "national_id",
    "spouse_name",
    "spouse_job",
    "spouse_mobile",
    "job",
    "referrer_code",
    "economic_no",
    "address2",
    "notes_more",
    "notes_secret",
    "currency2",
    "open_date",
    "spouse_birth_date",
    "debt_limit_grams",
    "show_karat",
];

/// The checked `profile` object of a party input as stored values (`null` clears one).
/// Without a `profile` object nothing is changed.
pub fn parse(input: &Value) -> Result<Vec<(&'static str, Value)>> {
    let Some(p) = input.get("profile").filter(|v| v.is_object()) else {
        return Ok(Vec::new());
    };
    let bad = |k: &str, why: &str| field_err(k, "validation", why);
    let mut out = Vec::with_capacity(ALL.len());
    let honorific = text(p, "honorific");
    if honorific
        .as_deref()
        .is_some_and(|h| h != "mr" && h != "mrs")
    {
        return Err(bad("honorific", "the honorific is `mr` or `mrs`"));
    }
    out.push(("honorific", json!(honorific)));
    for (k, max) in TEXTS {
        let v = text(p, k);
        if v.as_ref().is_some_and(|v| v.chars().count() > max) {
            return Err(bad(k, "the text is too long"));
        }
        if k == "email" && v.as_ref().is_some_and(|v| !v.contains('@')) {
            return Err(bad(k, "not an email address"));
        }
        out.push((k, json!(v)));
    }
    for k in DATES {
        let v = match text(p, k) {
            None => None,
            Some(d) => Some(
                sarbast_posting::posting::check_date(&d)
                    .map_err(|_| bad(k, "the date must be YYYY-MM-DD"))?,
            ),
        };
        out.push((k, json!(v)));
    }
    let satisfaction = match text(p, "satisfaction") {
        None => None,
        Some(v) => Some(
            v.parse::<i64>()
                .ok()
                .filter(|n| (1..=5).contains(n))
                .ok_or_else(|| bad("satisfaction", "from 1 to 5"))?,
        ),
    };
    out.push(("satisfaction", json!(satisfaction)));
    let discount = match text(p, "discount_percent") {
        None => None,
        Some(v) => Some(
            v.parse::<Decimal>()
                .ok()
                .filter(|d| *d >= Decimal::ZERO && *d <= Decimal::from(100) && d.scale() <= 2)
                .ok_or_else(|| bad("discount_percent", "from 0 to 100, two decimals"))?
                .normalize()
                .to_string(),
        ),
    };
    out.push(("discount_percent", json!(discount)));
    for (k, allowed) in [
        ("category", &CATEGORIES[..]),
        ("default_metal", &METALS[..]),
    ] {
        let v = text(p, k);
        if v.as_ref().is_some_and(|v| !allowed.contains(&v.as_str())) {
            return Err(bad(k, "unknown value"));
        }
        out.push((k, json!(v)));
    }
    let debt = match text(p, "debt_limit_grams") {
        None => None,
        Some(v) => Some(
            v.parse::<Decimal>()
                .ok()
                .filter(|d| *d >= Decimal::ZERO && d.scale() <= 3)
                .ok_or_else(|| bad("debt_limit_grams", "grams, three decimals at most"))?
                .normalize()
                .to_string(),
        ),
    };
    out.push(("debt_limit_grams", json!(debt)));
    let karat = text(p, "show_karat");
    if karat.as_deref().is_some_and(|v| v != "1") {
        return Err(bad("show_karat", "empty or 1"));
    }
    out.push(("show_karat", json!(karat)));
    for (k, min, max) in [("return_days", 0, 3650), ("doc_start", 1, 999_999_999)] {
        let v = match text(p, k) {
            None => None,
            Some(v) => Some(
                v.parse::<i64>()
                    .ok()
                    .filter(|n| (min..=max).contains(n))
                    .ok_or_else(|| bad(k, "a whole number in range"))?,
            ),
        };
        out.push((k, json!(v)));
    }
    Ok(out)
}

/// The filled profile fields of a stored party, all as text.
pub fn to_ui(r: &Record) -> Value {
    let mut out = Map::new();
    for k in ALL {
        let v = match r.get(k) {
            None | Some(Value::Null) => continue,
            Some(_) if DATES.contains(&k) => date_part(r, k),
            Some(Value::String(s)) if k == "discount_percent" || k == "debt_limit_grams" => s
                .parse::<Decimal>()
                .map_or_else(|_| s.clone(), |d| d.normalize().to_string()),
            Some(Value::String(s)) => s.clone(),
            Some(v) => v.to_string(),
        };
        out.insert(k.into(), json!(v));
    }
    Value::Object(out)
}

fn id_input(input: &Value, k: &str) -> Result<Uuid> {
    text(input, k)
        .and_then(|s| Uuid::parse_str(&s).ok())
        .ok_or_else(|| field_err(k, "validation", "an id is required"))
}

fn call_ui(r: &Record) -> Value {
    json!({
        "id": st::id_of(r).map(|u| u.to_string()).unwrap_or_default(),
        "date": date_part(r, "date"),
        "request": st::str_of(r, "request").unwrap_or(""),
        "result": st::str_of(r, "result").unwrap_or(""),
        "promised_on": date_part(r, "promised_on"),
    })
}

/// `sb_party.party.calls` `{id}`: the contact log of one party, newest first.
pub async fn calls(ctx: &Ctx, input: Value) -> Result<Value> {
    let party = id_input(&input, "id")?;
    crate::party::customers_only(ctx, party).await?;
    let filter = json!({ "party": { "eq": party.to_string() } });
    let rows = st::list_all(
        ctx,
        APP,
        "party_call",
        Some(filter),
        &["-date", "-created_at"],
    )
    .await?;
    Ok(Value::Array(rows.iter().map(call_ui).collect()))
}

/// `sb_party.party.add_call` `{id, date?, request, result?, promised_on?}`.
pub async fn add_call(ctx: &Ctx, input: Value) -> Result<Value> {
    let party = id_input(&input, "id")?;
    crate::party::customers_only(ctx, party).await?;
    let request = text(&input, "request")
        .ok_or_else(|| field_err("request", "validation", "write what was asked"))?;
    let result = text(&input, "result");
    for (k, v) in [("request", Some(&request)), ("result", result.as_ref())] {
        if v.is_some_and(|v| v.chars().count() > 500) {
            return Err(field_err(k, "validation", "500 characters at most"));
        }
    }
    st::get(ctx, APP, "party", party).await?;
    let promised_on = text(&input, "promised_on")
        .map(|d| {
            sarbast_posting::posting::check_date(&d)
                .map_err(|_| field_err("promised_on", "validation", "a date is YYYY-MM-DD"))
        })
        .transpose()?;
    let record = st::rec(json!({
        "party": party.to_string(),
        "date": date_input(ctx, &input).await?,
        "request": request,
        "result": result,
        "promised_on": promised_on,
    }));
    let saved = st::create(ctx, APP, "party_call", &record, &[]).await?;
    Ok(call_ui(&saved))
}

/// `sb_party.party.delete_call` `{id}` (the id of the log row).
pub async fn delete_call(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = id_input(&input, "id")?;
    let current = st::get(ctx, APP, "party_call", id).await?;
    st::delete(ctx, APP, "party_call", id, st::version_of(&current)).await?;
    Ok(json!({ "ok": true }))
}
