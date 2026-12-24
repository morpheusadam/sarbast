//! Foreign-currency helpers shared by every area: the rate table lookup and the base conversion.
//!
//! A rate is "base units per one unit of the currency", a decimal string with at most 12 places.
//! Rate rows live in `setup.company.currency_rates` (`{code, rate, buy_rate, sell_rate, date?}`).
//! The money area re-exports these; the ledger opening uses them directly (it cannot depend on
//! money). Spec: `Eqtesad-Specs/currency-rate-model.md`.

use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use serde_json::Value;
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::st;

/// A rate found in the table with the date of its row (`None` for an undated row).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RateHit {
    pub rate: Decimal,
    pub date: Option<String>,
}

/// The rate of `code` in force on `date` (`YYYY-MM-DD`): the latest row dated on or before
/// `date`, else the undated row. `side` "buy" / "sell" takes `buy_rate` / `sell_rate` when the
/// row has it, else the plain `rate`.
pub fn rate_hit(rows: &[Value], code: &str, date: &str, side: Option<&str>) -> Option<RateHit> {
    let mut dated: Option<(&str, Decimal)> = None;
    let mut undated = None;
    let key = match side {
        Some("buy") => "buy_rate",
        Some("sell") => "sell_rate",
        _ => "rate",
    };
    for r in rows.iter().filter(|r| r["code"].as_str() == Some(code)) {
        let Some(rate) = r[key]
            .as_str()
            .or_else(|| r["rate"].as_str())
            .and_then(|x| x.parse::<Decimal>().ok())
        else {
            continue;
        };
        match r["date"].as_str().filter(|d| !d.is_empty()) {
            None => undated = Some(rate),
            Some(d) if d <= date && dated.is_none_or(|(b, _)| d > b) => dated = Some((d, rate)),
            Some(_) => {}
        }
    }
    dated
        .map(|(d, r)| RateHit {
            rate: r,
            date: Some(d.to_string()),
        })
        .or(undated.map(|r| RateHit {
            rate: r,
            date: None,
        }))
        .filter(|h| h.rate > Decimal::ZERO)
}

/// [`rate_hit`] without the row date.
pub fn rate_on_side(rows: &[Value], code: &str, date: &str, side: Option<&str>) -> Option<Decimal> {
    rate_hit(rows, code, date, side).map(|h| h.rate)
}

/// The rate of `code` in force on `date` (no buy / sell side).
pub fn rate_on(rows: &[Value], code: &str, date: &str) -> Option<Decimal> {
    rate_on_side(rows, code, date, None)
}

/// `amount` (minor units of a unit with `us` decimals) at `rate`, in base minor units (`bs`
/// decimals), rounded half away from zero. `None` when the result is not above zero.
pub fn convert(amount: i128, us: u32, rate: Decimal, bs: u32) -> Option<i128> {
    let v = Decimal::try_from_i128_with_scale(amount, us)
        .ok()?
        .checked_mul(rate)?
        .checked_mul(Decimal::from(10i64.checked_pow(bs)?))?;
    v.round_dp_with_strategy(0, rust_decimal::RoundingStrategy::MidpointAwayFromZero)
        .to_i128()
        .filter(|b| *b > 0)
}

/// The company rate rows (`setup.company.currency_rates`), empty when none are set.
pub async fn rate_rows(ctx: &Ctx) -> Result<Vec<Value>> {
    let c = st::list(ctx, "setup", "company", None, &[], 1).await?;
    Ok(c.first()
        .and_then(|c| c.get("currency_rates").and_then(Value::as_array).cloned())
        .unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn rows() -> Vec<Value> {
        vec![
            json!({"code": "USD", "rate": "40000"}),
            json!({"code": "USD", "rate": "42000", "date": "2026-01-10"}),
            json!({"code": "USD", "rate": "43000.5", "date": "2026-02-01"}),
            json!({"code": "EUR", "rate": "0"}),
        ]
    }

    #[test]
    fn picks_latest_dated_row_on_or_before() {
        let h = rate_hit(&rows(), "USD", "2026-01-31", None).unwrap();
        assert_eq!(h.rate, "42000".parse::<Decimal>().unwrap());
        assert_eq!(h.date.as_deref(), Some("2026-01-10"));
        let h = rate_hit(&rows(), "USD", "2026-03-01", None).unwrap();
        assert_eq!(h.date.as_deref(), Some("2026-02-01"));
    }

    #[test]
    fn falls_back_to_undated_row_and_rejects_zero() {
        let h = rate_hit(&rows(), "USD", "2025-12-31", None).unwrap();
        assert_eq!(h.date, None);
        assert_eq!(h.rate, "40000".parse::<Decimal>().unwrap());
        assert!(rate_on(&rows(), "EUR", "2026-01-01").is_none());
        assert!(rate_on(&rows(), "GBP", "2026-01-01").is_none());
    }

    #[test]
    fn converts_across_scales_half_away_from_zero() {
        // 12.34 USD (scale 2) at 42000 IRR (scale 0) = 518280
        let r = "42000".parse::<Decimal>().unwrap();
        assert_eq!(convert(1234, 2, r, 0), Some(518_280));
        // 0.005 at rate 1 into a scale-2 base: 0.005 -> 1 (half away from zero)
        assert_eq!(convert(5, 3, Decimal::ONE, 2), Some(1));
        assert_eq!(convert(0, 2, r, 0), None);
    }
}
