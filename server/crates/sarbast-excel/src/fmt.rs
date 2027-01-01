//! Value formatting for the export: minor units, dates (Gregorian or Jalali), names.

use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use serde_json::Value;

use crate::xlsx::Cell;

/// Integer minor units (decimal string / number) to a major-unit number with `scale` places.
pub fn minor_to_num(v: &Value, scale: u8) -> Option<f64> {
    let d = parse_decimal(v)?;
    let div = Decimal::from(10u64.pow(scale as u32));
    (d / div).to_f64()
}

/// A decimal field (string or number) as a decimal.
pub fn parse_decimal(v: &Value) -> Option<Decimal> {
    match v {
        Value::String(s) => s.trim().parse::<Decimal>().ok(),
        Value::Number(n) => n.to_string().parse::<Decimal>().ok(),
        _ => None,
    }
}

/// `YYYY-MM-DD` (+ optional `THH:MM[:SS]`) split into numbers.
pub fn parse_iso(s: &str) -> Option<(i32, u32, u32, u32, u32, u32)> {
    let b = s.as_bytes();
    if b.len() < 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    let y = s.get(0..4)?.parse().ok()?;
    let m = s.get(5..7)?.parse().ok()?;
    let d = s.get(8..10)?.parse().ok()?;
    let (mut hh, mut mi, mut ss) = (0, 0, 0);
    if s.len() >= 16 && (b[10] == b'T' || b[10] == b' ') {
        hh = s.get(11..13)?.parse().ok()?;
        mi = s.get(14..16)?.parse().ok()?;
        if s.len() >= 19 {
            ss = s.get(17..19)?.parse().unwrap_or(0);
        }
    }
    Some((y, m, d, hh, mi, ss))
}

/// A date field as a cell: a real Excel date for Gregorian, `YYYY/MM/DD` text for Jalali.
pub fn date_cell(s: &str, jalali: bool) -> Cell {
    let Some((y, m, d, ..)) = parse_iso(s) else {
        return Cell::Text(s.to_string());
    };
    if jalali {
        if let Some((jy, jm, jd)) = (sarbast_nlu::date::Date { y, m, d }).jalali() {
            return Cell::Text(format!("{jy:04}/{jm:02}/{jd:02}"));
        }
        return Cell::Text(s.to_string());
    }
    Cell::Date(y, m, d)
}

/// A datetime field as a cell.
pub fn datetime_cell(s: &str, jalali: bool) -> Cell {
    let Some((y, m, d, hh, mi, ss)) = parse_iso(s) else {
        return Cell::Text(s.to_string());
    };
    if jalali {
        if let Some((jy, jm, jd)) = (sarbast_nlu::date::Date { y, m, d }).jalali() {
            return Cell::Text(format!("{jy:04}/{jm:02}/{jd:02} {hh:02}:{mi:02}"));
        }
        return Cell::Text(s.to_string());
    }
    Cell::DateTime(y, m, d, hh, mi, ss)
}

/// ASCII slug of a company name for the folder (`Zmeryar-Excel/<slug>/`).
pub fn slug(name: &str) -> String {
    let mut out = String::new();
    let mut dash = false;
    for ch in name.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            dash = false;
        } else if !dash && !out.is_empty() {
            out.push('-');
            dash = true;
        }
    }
    let t = out.trim_matches('-').to_string();
    if t.is_empty() { "company".into() } else { t }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn minor_units_follow_scale() {
        assert_eq!(minor_to_num(&json!("123456"), 2), Some(1234.56));
        assert_eq!(minor_to_num(&json!("5000"), 0), Some(5000.0));
        assert_eq!(minor_to_num(&json!("-250"), 3), Some(-0.25));
        assert_eq!(minor_to_num(&json!(null), 2), None);
    }

    #[test]
    fn dates_gregorian_and_jalali() {
        assert_eq!(date_cell("2026-03-21", false), Cell::Date(2026, 3, 21));
        assert_eq!(
            date_cell("2026-03-21", true),
            Cell::Text("1405/01/01".into())
        );
        assert_eq!(
            datetime_cell("2026-03-21T10:30:00Z", false),
            Cell::DateTime(2026, 3, 21, 10, 30, 0)
        );
        assert_eq!(date_cell("junk", false), Cell::Text("junk".into()));
    }

    #[test]
    fn slugs() {
        assert_eq!(slug("Zarnegar Gold Ltd."), "zarnegar-gold-ltd");
        assert_eq!(slug("طلای زرنگار"), "company");
    }
}
