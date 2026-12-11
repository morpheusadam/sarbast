//! Small helpers shared by the party capabilities (and reused by stock and trade).

use rust_decimal::Decimal;
use sarbast_posting::{Code, st};
use serde_json::{Map, Value, json};
use sotun_kernel::Ctx;
use sotun_types::{Error, FieldError, Result};

/// Code of the company's base currency unit (`setup.company.base_unit` -> `ledger.unit.code`).
/// Falls back to `IQD` when the workspace has no company or unit yet.
pub async fn base_unit_code(ctx: &Ctx) -> Result<String> {
    let company = st::list(ctx, "setup", "company", None, &[], 1).await?;
    if let Some(unit) = company.first().and_then(|c| st::uuid_of(c, "base_unit"))
        && let Ok(r) = st::get(ctx, "ledger", "unit", unit).await
        && let Some(code) = st::str_of(&r, "code")
    {
        return Ok(code.to_string());
    }
    Ok("IQD".into())
}

/// The UI `Money` shape: `{ unit, minor }` with `minor` as an integer string.
pub fn money(unit: &str, minor: i128) -> Value {
    json!({ "unit": unit, "minor": minor.to_string() })
}

/// A `validation` error with one field issue at `field` (a plain path like `name` or
/// `lines.0.qty`, which the UI shows under that form field).
pub fn field_err(field: &str, code: &str, detail: &str) -> Error {
    let mut e = Code::Validation.error().detail(detail);
    e.errors.push(FieldError::new(field, code, detail));
    e
}

/// The input as an object, or a `validation` error.
pub fn obj(input: &Value) -> Result<&Map<String, Value>> {
    input
        .as_object()
        .ok_or_else(|| Code::Validation.with("the input must be an object", &[]))
}

/// A trimmed, non-empty string field of the input.
pub fn text(input: &Value, k: &str) -> Option<String> {
    input
        .get(k)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// An integer-string (or JSON integer) field; `None` when absent or null.
/// A present value that is not a whole number is a `validation` error on `field`.
pub fn int_str(input: &Value, k: &str, field: &str) -> Result<Option<i128>> {
    match input.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if s.trim().is_empty() => Ok(None),
        Some(Value::String(s)) => s.trim().parse::<i128>().map(Some).map_err(|_| {
            field_err(
                field,
                "validation",
                &format!("`{k}` must be a whole number"),
            )
        }),
        Some(Value::Number(n)) => n.as_i64().map(|v| Some(i128::from(v))).ok_or_else(|| {
            field_err(
                field,
                "validation",
                &format!("`{k}` must be a whole number"),
            )
        }),
        Some(_) => Err(field_err(
            field,
            "validation",
            &format!("`{k}` must be a whole number"),
        )),
    }
}

/// The calendar date (`YYYY-MM-DD`) of an RFC 3339 timestamp field.
pub fn date_part(r: &sotun_store::Record, k: &str) -> String {
    st::str_of(r, k)
        .map(|s| s.chars().take(10).collect())
        .unwrap_or_default()
}

/// The store's phone rule (5 to 20 digits, only digits, spaces and `+ - ( ) .`).
pub fn phone_ok(s: &str) -> bool {
    let digits = s.chars().filter(char::is_ascii_digit).count();
    (5..=20).contains(&digits)
        && s.chars()
            .all(|c| c.is_ascii_digit() || matches!(c, '+' | ' ' | '-' | '(' | ')' | '.'))
}

/// Next code `<prefix><n>` after the highest numeric suffix among `codes`, padded to `width`.
pub fn next_code<'a>(prefix: &str, width: usize, codes: impl Iterator<Item = &'a str>) -> String {
    let max = codes
        .filter_map(|c| c.strip_prefix(prefix))
        .filter_map(|n| n.parse::<u64>().ok())
        .max()
        .unwrap_or(0);
    format!("{prefix}{:0width$}", max + 1)
}

/// Split a pasted CSV/TSV text into trimmed rows of trimmed cells; blank lines are dropped.
pub fn parse_rows(text: &str) -> Vec<Vec<String>> {
    text.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(|l| {
            l.split([',', '\t', ';'])
                .map(|c| c.trim().to_string())
                .collect()
        })
        .collect()
}

/// One import preview issue (`ImportPreview.issues[]`); `row` counts data rows from 1.
#[derive(Debug, Clone, serde::Serialize)]
pub struct Issue {
    pub row: usize,
    pub column: String,
    pub code: String,
}

impl Issue {
    pub fn new(row: usize, column: String, code: &str) -> Self {
        Self {
            row,
            column,
            code: code.to_string(),
        }
    }
}

/// Header and data rows of a pasted import text; more than `max` data rows is a `validation`
/// error on `text`.
pub fn split_import(text: &str, max: usize) -> Result<(Vec<String>, Vec<Vec<String>>)> {
    let mut rows = parse_rows(text);
    if rows.is_empty() {
        return Ok((Vec::new(), Vec::new()));
    }
    let header = rows.remove(0);
    if rows.len() > max {
        return Err(field_err(
            "text",
            "validation",
            &format!("an import holds at most {max} rows"),
        ));
    }
    Ok((header, rows))
}

/// A decimal field of a record (the store delivers decimals as strings); zero when absent.
pub fn dec_of(r: &sotun_store::Record, k: &str) -> Decimal {
    match r.get(k) {
        Some(Value::String(s)) => s.parse().unwrap_or(Decimal::ZERO),
        Some(Value::Number(n)) => n.to_string().parse().unwrap_or(Decimal::ZERO),
        _ => Decimal::ZERO,
    }
}

/// The UI `DecStr` form of a decimal: no trailing zeros, `0` for zero.
pub fn dec_str(d: Decimal) -> String {
    if d.is_zero() {
        "0".into()
    } else {
        d.normalize().to_string()
    }
}

/// A decimal-string (or JSON number) field; `None` when absent, null or blank. A present value that
/// is not a plain decimal is a `validation` error on `field`.
pub fn dec_input(input: &Value, k: &str, field: &str) -> Result<Option<Decimal>> {
    let bad = || {
        field_err(
            field,
            "validation",
            &format!("`{k}` must be a decimal number"),
        )
    };
    let s = match input.get(k) {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(_) => return Err(bad()),
    };
    if s.is_empty() {
        return Ok(None);
    }
    let body = s.strip_prefix('-').unwrap_or(&s);
    let plain = body.split_once('.').map_or(
        !body.is_empty() && body.chars().all(|c| c.is_ascii_digit()),
        |(a, b)| {
            !a.is_empty()
                && !b.is_empty()
                && a.chars().all(|c| c.is_ascii_digit())
                && b.chars().all(|c| c.is_ascii_digit())
        },
    );
    if !plain {
        return Err(bad());
    }
    s.parse::<Decimal>().map(Some).map_err(|_| bad())
}

/// Today's date (UTC) as `YYYY-MM-DD`.
pub fn today() -> String {
    time::OffsetDateTime::now_utc().date().to_string()
}

/// A `YYYY-MM-DD` date field of the input, or today when absent. A malformed date is a
/// `validation` error on `date`.
pub fn date_input(input: &Value) -> Result<String> {
    match text(input, "date") {
        None => Ok(today()),
        Some(d) => sarbast_posting::posting::check_date(&d)
            .map_err(|_| field_err("date", "validation", "`date` must be YYYY-MM-DD")),
    }
}

/// Set or clear the `photo` field of one record. `input.photo` is `{name, content_type,
/// data_base64}` (an image) or null; the picture it replaces is deleted.
pub async fn set_photo(
    ctx: &Ctx,
    app: &str,
    model: &str,
    id: uuid::Uuid,
    input: &Value,
) -> Result<Value> {
    let files = ctx.resource::<sotun_files::FileService>()?;
    let pool = ctx.resource::<sqlx::PgPool>()?;
    let current = st::get(ctx, app, model, id).await?;
    let new = match input.get("photo") {
        None | Some(Value::Null) => Value::Null,
        Some(p) => {
            let image = p
                .get("content_type")
                .and_then(Value::as_str)
                .is_some_and(|t| t.starts_with("image/"));
            if !image {
                return Err(Error::validation(vec![FieldError {
                    path: "photo".into(),
                    code: "validation".into(),
                    message: "a picture is needed".into(),
                    hint: None,
                }]));
            }
            files.attach(&pool, ctx, p).await?
        }
    };
    let has = !new.is_null();
    st::update(
        ctx,
        app,
        model,
        id,
        st::version_of(&current),
        &st::rec(json!({ "photo": new })),
        &[],
    )
    .await?;
    if let Some(old) = current.get("photo") {
        files.discard(&pool, ctx, old).await?;
    }
    Ok(json!({ "ok": true, "has_photo": has }))
}

/// The picture of one record as `{data_url}` (null when it has none).
pub async fn photo(ctx: &Ctx, app: &str, model: &str, id: uuid::Uuid) -> Result<Value> {
    let files = ctx.resource::<sotun_files::FileService>()?;
    let pool = ctx.resource::<sqlx::PgPool>()?;
    let current = st::get(ctx, app, model, id).await?;
    let url = match current.get("photo") {
        Some(f) => files.data_url(&pool, ctx, f).await?,
        None => None,
    };
    Ok(json!({ "data_url": url }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phones() {
        assert!(phone_ok("+964 750 123 4567"));
        assert!(phone_ok("(0750) 123-45"));
        assert!(!phone_ok("1234"));
        assert!(!phone_ok("abc12345"));
        assert!(!phone_ok(""));
    }

    #[test]
    fn codes() {
        let v = ["C-0001", "C-0009", "S-0100", "C-x"];
        assert_eq!(next_code("C-", 4, v.iter().copied()), "C-0010");
        assert_eq!(next_code("S-", 4, v.iter().copied()), "S-0101");
        assert_eq!(next_code("IT-", 3, std::iter::empty()), "IT-001");
    }

    #[test]
    fn rows() {
        let r = parse_rows("name,phone\r\n\r\n Ali ; 0750 \nBob\tx\n");
        assert_eq!(r.len(), 3);
        assert_eq!(r[1], vec!["Ali", "0750"]);
        assert_eq!(r[2], vec!["Bob", "x"]);
    }

    #[test]
    fn decimals() {
        let v = json!({"a": "1.50", "b": "-2", "c": "1e3", "d": ".5", "e": 3, "f": "x"});
        assert_eq!(
            dec_input(&v, "a", "a").unwrap().map(dec_str),
            Some("1.5".into())
        );
        assert_eq!(
            dec_input(&v, "b", "b").unwrap().map(dec_str),
            Some("-2".into())
        );
        assert!(dec_input(&v, "c", "c").is_err());
        assert!(dec_input(&v, "d", "d").is_err());
        assert_eq!(
            dec_input(&v, "e", "e").unwrap().map(dec_str),
            Some("3".into())
        );
        assert!(dec_input(&v, "f", "f").is_err());
        assert_eq!(dec_input(&v, "zz", "zz").unwrap(), None);
        assert_eq!(dec_str(Decimal::new(-0, 2)), "0");
    }

    #[test]
    fn ints() {
        let v = json!({"a": "12", "b": null, "c": "1.5", "d": 7, "e": ""});
        assert_eq!(int_str(&v, "a", "a").unwrap(), Some(12));
        assert_eq!(int_str(&v, "b", "b").unwrap(), None);
        assert!(int_str(&v, "c", "c").is_err());
        assert_eq!(int_str(&v, "d", "d").unwrap(), Some(7));
        assert_eq!(int_str(&v, "e", "e").unwrap(), None);
        assert_eq!(int_str(&v, "zz", "zz").unwrap(), None);
    }
}
