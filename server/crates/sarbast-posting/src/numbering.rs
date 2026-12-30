//! Document numbers from `setup.number_series` (SB-13).
//!
//! `next` bumps the series with the Sotun counter (one locked update), so concurrent callers queue
//! and each gets a distinct number: no retries, no version conflicts. Inside a unit of work the
//! number is given back when the unit fails (no hole) and the series row stays locked until the
//! commit, so take the number last. Outside a unit, a caller that takes a number and then fails
//! leaves a hole.

use serde_json::json;
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::errors::Code;
use crate::st;

/// A number taken from a series.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Number {
    /// The raw counter value.
    pub value: i64,
    /// `prefix` + the value left-padded with zeros to `padding` digits.
    pub text: String,
}

/// Take the next number of the series `series_key`.
pub async fn next(ctx: &Ctx, series_key: &str) -> Result<Number> {
    let series =
        match st::find_one(ctx, "setup", "number_series", json!({ "key": series_key })).await? {
            Some(r) => r,
            None => seed_series(ctx, series_key).await?,
        };
    let id = st::id_of(&series)?;
    let after = st::increment(ctx, "setup", "number_series", id, "next", 1).await?;
    let value = st::int_of(&after, "next").unwrap_or(2) - 1;
    let padding = st::int_of(&after, "padding").unwrap_or(0).clamp(0, 30) as usize;
    let prefix = st::str_of(&after, "prefix").unwrap_or("");
    Ok(Number {
        value,
        text: format!("{prefix}{value:0padding$}"),
    })
}

/// The number [`next`] would give now, without taking it: another save may still get it first.
/// `None` when there is no such series and none is seeded for it.
pub async fn peek(ctx: &Ctx, series_key: &str) -> Result<Option<String>> {
    let found = st::find_one(ctx, "setup", "number_series", json!({ "key": series_key })).await?;
    let Some(r) = found else {
        return Ok(seed_prefix(series_key).map(|p| format!("{p}{:0w$}", 1, w = SEED_PADDING)));
    };
    let value = st::int_of(&r, "next").unwrap_or(1);
    let padding = st::int_of(&r, "padding").unwrap_or(0).clamp(0, 30) as usize;
    let prefix = st::str_of(&r, "prefix").unwrap_or("");
    Ok(Some(format!("{prefix}{value:0padding$}")))
}

const SEED_PADDING: usize = 6;

/// Only the journal, payment and transfer series are seeded (invoices number themselves without a
/// series); a specific one (e.g. `gold_voucher`) stays missing so its caller falls back to the base
/// series.
fn seed_prefix(key: &str) -> Option<&'static str> {
    match key {
        "journal" => Some("J-"),
        "payment" => Some("PAY-"),
        "transfer" => Some("TR-"),
        _ => None,
    }
}

/// A new company has no series yet: create a missing base series on first use.
async fn seed_series(ctx: &Ctx, key: &str) -> Result<sotun_store::Record> {
    let not_found = || {
        Code::NotFound.with(
            format!("number series `{key}` does not exist"),
            &[("series", key.to_string())],
        )
    };
    let prefix = seed_prefix(key).ok_or_else(not_found)?;
    let rec = json!({ "key": key, "prefix": prefix, "next": 1, "padding": SEED_PADDING });
    match st::create(ctx, "setup", "number_series", &st::rec(rec), &[]).await {
        Ok(r) => Ok(r),
        Err(e) if st::is_duplicate(&e) => {
            st::find_one(ctx, "setup", "number_series", json!({ "key": key }))
                .await?
                .ok_or_else(not_found)
        }
        Err(e) => Err(crate::errors::map_store(e)),
    }
}
