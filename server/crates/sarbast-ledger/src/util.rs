//! Small helpers shared by the ledger capabilities: the base unit, money on the wire, dates and
//! input parsing.

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::{Error, Result};
use time::{Date, Month};
use uuid::Uuid;

use sarbast_posting::{Code, st};

/// Unit code used when the company has no base unit yet.
pub const FALLBACK_UNIT: &str = "IQD";

/// Code of the company base unit (`setup.company.base_unit`), else the first currency unit, else
/// [`FALLBACK_UNIT`].
pub async fn base_unit(ctx: &Ctx) -> Result<String> {
    let company = st::list(ctx, "setup", "company", None, &[], 1).await?;
    if let Some(id) = company.first().and_then(|c| st::uuid_of(c, "base_unit"))
        && let Ok(u) = st::get(ctx, "ledger", "unit", id).await
        && let Some(code) = st::str_of(&u, "code")
    {
        return Ok(code.to_string());
    }
    let units = st::list(
        ctx,
        "ledger",
        "unit",
        Some(json!({ "kind": "currency" })),
        &["code"],
        1,
    )
    .await?;
    Ok(units
        .first()
        .and_then(|u| st::str_of(u, "code"))
        .unwrap_or(FALLBACK_UNIT)
        .to_string())
}

/// `{unit, minor}` as the UI expects it (minor units as a decimal string).
pub fn money(unit: &str, minor: i128) -> Value {
    json!({ "unit": unit, "minor": minor.to_string() })
}

/// Parse an integer amount sent as a string or a JSON integer. Empty means zero.
pub fn parse_minor(v: Option<&Value>, field: &str) -> Result<i128> {
    let bad = || {
        Code::Validation.with(
            format!("`{field}` must be a whole number of minor units"),
            &[("field", field.to_string())],
        )
    };
    match v {
        None | Some(Value::Null) => Ok(0),
        Some(Value::String(s)) if s.trim().is_empty() => Ok(0),
        Some(Value::String(s)) => s.trim().parse::<i128>().map_err(|_| bad()),
        Some(Value::Number(n)) => n.as_i64().map(i128::from).ok_or_else(bad),
        _ => Err(bad()),
    }
}

/// A required uuid field of the input.
pub fn uuid_field(input: &Value, field: &str) -> Result<Uuid> {
    input
        .get(field)
        .and_then(Value::as_str)
        .and_then(|s| Uuid::try_parse(s).ok())
        .ok_or_else(|| {
            Code::Validation.with(
                format!("`{field}` must be a uuid"),
                &[("field", field.to_string())],
            )
        })
}

/// A required `YYYY-MM-DD` field of the input.
pub fn date_field(input: &Value, field: &str) -> Result<Date> {
    input
        .get(field)
        .and_then(Value::as_str)
        .and_then(parse_date)
        .ok_or_else(|| {
            Code::Validation.with(
                format!("`{field}` must be a date (YYYY-MM-DD)"),
                &[("field", field.to_string())],
            )
        })
}

/// Parse `YYYY-MM-DD`.
pub fn parse_date(s: &str) -> Option<Date> {
    let mut it = s.split('-');
    let y: i32 = it.next()?.parse().ok()?;
    let m: u8 = it.next()?.parse().ok()?;
    let d: u8 = it.next()?.parse().ok()?;
    if it.next().is_some() || s.len() != 10 {
        return None;
    }
    Date::from_calendar_date(y, Month::try_from(m).ok()?, d).ok()
}

/// Format as `YYYY-MM-DD`.
pub fn fmt_date(d: Date) -> String {
    format!("{:04}-{:02}-{:02}", d.year(), u8::from(d.month()), d.day())
}

/// Today on the shop's calendar.
pub async fn today(ctx: &Ctx) -> Result<Date> {
    let day = sarbast_posting::clock::today(ctx).await?;
    parse_date(&day).ok_or_else(|| Error::internal().detail(format!("bad day `{day}`")))
}

/// First day of the month of `d`.
pub fn month_start(d: Date) -> Date {
    d.replace_day(1).unwrap_or(d)
}

/// First day of the month `n` months after the month of `d` (negative goes back).
pub fn add_months(d: Date, n: i32) -> Date {
    let total = d.year() * 12 + i32::from(u8::from(d.month())) - 1 + n;
    let (y, m) = (total.div_euclid(12), total.rem_euclid(12) + 1);
    let month = Month::try_from(m as u8).unwrap_or(Month::January);
    Date::from_calendar_date(y, month, 1).unwrap_or(d)
}

/// Last day of the month of `d`.
pub fn month_end(d: Date) -> Date {
    add_months(d, 1).previous_day().unwrap_or(d)
}

/// The account types whose balance is debit minus credit.
pub fn debit_nature(account_type: &str) -> bool {
    matches!(account_type, "asset" | "expense")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_round_trip_and_month_math() {
        let d = parse_date("2026-12-31").expect("date");
        assert_eq!(fmt_date(d), "2026-12-31");
        assert_eq!(fmt_date(month_start(d)), "2026-12-01");
        assert_eq!(fmt_date(add_months(d, 1)), "2027-01-01");
        assert_eq!(fmt_date(add_months(d, -12)), "2025-12-01");
        assert_eq!(
            fmt_date(month_end(parse_date("2028-02-10").unwrap())),
            "2028-02-29"
        );
        assert!(parse_date("2026-13-01").is_none());
        assert!(parse_date("2026-1-01").is_none());
    }

    #[test]
    fn minor_amounts_parse_strictly() {
        assert_eq!(parse_minor(Some(&json!("120")), "x").unwrap(), 120);
        assert_eq!(parse_minor(Some(&json!("")), "x").unwrap(), 0);
        assert_eq!(parse_minor(None, "x").unwrap(), 0);
        assert_eq!(parse_minor(Some(&json!(7)), "x").unwrap(), 7);
        assert!(parse_minor(Some(&json!("1.5")), "x").is_err());
        assert!(parse_minor(Some(&json!(true)), "x").is_err());
    }
}
