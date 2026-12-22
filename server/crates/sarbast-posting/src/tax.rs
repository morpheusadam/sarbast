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
///
/// Returns 0 when the amount cannot be computed (overflow); a posting path must use
/// [`line_tax_checked`] so a wrong tax is never booked silently.
pub fn line_tax(net: i128, rate: Decimal) -> i128 {
    line_tax_exact(net, rate).unwrap_or(0)
}

/// [`line_tax`], but an amount that overflows is an error instead of a silent zero.
pub fn line_tax_checked(net: i128, rate: Decimal) -> Result<i128> {
    line_tax_exact(net, rate).ok_or_else(|| {
        sotun_types::Error::bad_request("tax.overflow")
            .detail("this amount is too large to compute its tax")
    })
}

fn line_tax_exact(net: i128, rate: Decimal) -> Option<i128> {
    // a Decimal holds a 96-bit mantissa; anything wider cannot be converted
    if net.unsigned_abs() >= 1u128 << 96 {
        return None;
    }
    Decimal::try_from(net)
        .ok()?
        .checked_mul(rate)
        .and_then(|v| crate::num::div_round_decimal(v, Decimal::ONE_HUNDRED, 0, Mode::HalfUp))
        .and_then(|t| t.to_i128())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checked_tax_rounds_half_up_and_refuses_overflow() {
        let rate = Decimal::new(5, 0);
        assert_eq!(line_tax_checked(1_050, rate).unwrap(), 53);
        assert_eq!(line_tax_checked(0, rate).unwrap(), 0);
        let err = line_tax_checked(i128::MAX, rate).expect_err("overflow is an error");
        assert_eq!(err.code.as_str(), "tax.overflow");
        // the unchecked form keeps its old contract for callers outside the posting path
        assert_eq!(line_tax(i128::MAX, rate), 0);
    }
}
