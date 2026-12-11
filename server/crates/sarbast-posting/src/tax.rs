//! The one VAT rule every module shares: the country profile's rate, rounded half up per line.

use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::{Mode, st};

/// The company's VAT rate in percent: `tax_rate_pct` of its country profile, else zero.
pub async fn tax_rate(ctx: &Ctx) -> Result<Decimal> {
    let company = st::list(ctx, "setup", "company", None, &[], 1).await?;
    let Some(code) = company
        .first()
        .and_then(|c| st::str_of(c, "country_profile"))
        .filter(|c| !c.is_empty())
    else {
        return Ok(Decimal::ZERO);
    };
    let rows = st::list(
        ctx,
        "setup",
        "country_profile",
        Some(json!({ "code": code })),
        &[],
        1,
    )
    .await?;
    Ok(rows
        .first()
        .and_then(|r| r.get("data"))
        .and_then(|d| d.get("tax_rate_pct"))
        .and_then(Value::as_str)
        .and_then(|s| s.parse().ok())
        .unwrap_or(Decimal::ZERO))
}

/// VAT on one line's net amount, rounded half up to a whole minor unit.
pub fn line_tax(net: i128, rate: Decimal) -> i128 {
    Decimal::from_i128_with_scale(net, 0)
        .checked_mul(rate)
        .and_then(|v| crate::num::div_round_decimal(v, Decimal::ONE_HUNDRED, 0, Mode::HalfUp))
        .and_then(|t| t.to_i128())
        .unwrap_or(0)
}
