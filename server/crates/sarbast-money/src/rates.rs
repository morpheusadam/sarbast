//! Foreign-currency rates for receipts, payments and other money documents.
//!
//! A document in a currency other than the base currency freezes four facts when it is saved:
//! the base equivalent, the rate, where the rate came from and when. Later rate rows never touch
//! a saved document. A rate is "base units per one unit of the currency".
//!
//! Where a rate comes from, in order: `base_minor` typed by the user, a manual `rate`, a live
//! fetch (`live_rate`, from a pluggable [`RateSource`]), then the company rate table for the
//! document date. Manual entry is the default; a live fetch happens only when asked for.

use std::sync::OnceLock;

use async_trait::async_trait;
use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use sarbast_posting::{Code, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::{Error, Result};
use uuid::Uuid;

use crate::common::{company, in_date, in_minor, in_str, rate_on_side};

/// The open exchange-rate feed (free, no key).
pub const ER_API_FEED: &str = "https://open.er-api.com/v6/latest/";
/// Live source ids accepted by `source` / `rate_source`.
pub const SOURCES: [&str; 2] = ["er_api", "iran_market"];

/// One live rate provider: the rate of `code` in base units per one unit of `code`.
#[async_trait]
pub trait RateSource: Send + Sync {
    /// The source id stored on the document.
    fn id(&self) -> &'static str;
    /// Fetch the rate of `code` in `base` now.
    async fn fetch(&self, base: &str, code: &str) -> Result<Decimal>;
}

/// The feed adapter: `https://open.er-api.com/v6/latest/<BASE>` lists units of X per one base.
pub struct ErApi;

/// The rate of `code` in base units from a feed answer (`{result, rates: {CODE: per-base}}`),
/// inverted to 12 decimals. `None` when the feed has no usable rate for `code`.
pub fn parse_er_feed(feed: &Value, code: &str) -> Option<Decimal> {
    if feed["result"].as_str().is_some_and(|r| r != "success") {
        return None;
    }
    let per_base = match &feed["rates"][code.to_uppercase()] {
        Value::String(s) => s.parse::<Decimal>().ok()?,
        Value::Number(n) => n.to_string().parse::<Decimal>().ok()?,
        _ => return None,
    };
    if per_base <= Decimal::ZERO {
        return None;
    }
    Some((Decimal::ONE / per_base).round_dp(12)).filter(|r| *r > Decimal::ZERO)
}

#[async_trait]
impl RateSource for ErApi {
    fn id(&self) -> &'static str {
        "er_api"
    }
    async fn fetch(&self, base: &str, code: &str) -> Result<Decimal> {
        let url = format!("{ER_API_FEED}{}", base.to_uppercase());
        let feed = sotun_notify::fetch::get_json(&url, 200_000).await?;
        parse_er_feed(&feed, code).ok_or_else(|| unavailable(code, "the feed has no such rate"))
    }
}

/// The slot for an Iranian market rate provider. No provider is built in (the real ones need a
/// key or a paid plan); an installation registers one with [`set_iran_provider`].
static IRAN_PROVIDER: OnceLock<Box<dyn RateSource>> = OnceLock::new();

/// Register the Iranian market provider (once per process; later calls are ignored).
pub fn set_iran_provider(p: Box<dyn RateSource>) {
    let _ = IRAN_PROVIDER.set(p);
}

/// A deterministic local provider for tests: no network, no key. Every currency is priced
/// against a fixed per-USD table, so `rate = per_usd[base] / per_usd[code]`.
pub struct FakeMarket;

/// Units of each currency per one USD: (code, mantissa, scale).
const FAKE_PER_USD: [(&str, i64, u32); 8] = [
    ("USD", 1, 0),
    ("AED", 36725, 4),
    ("TRY", 345, 1),
    ("IQD", 1310, 0),
    ("IRT", 62000, 0),
    ("IRR", 620000, 0),
    ("EUR", 92, 2),
    ("GBP", 79, 2),
];

fn fake_per_usd(code: &str) -> Option<Decimal> {
    let up = code.to_uppercase();
    FAKE_PER_USD
        .iter()
        .find(|(c, _, _)| *c == up)
        .map(|(_, n, s)| Decimal::new(*n, *s))
}

/// The fake cross rate of `code` in `base` units (12 decimals), or `None` for an unknown code.
pub fn fake_rate(base: &str, code: &str) -> Option<Decimal> {
    let (b, c) = (fake_per_usd(base)?, fake_per_usd(code)?);
    Some((b / c).round_dp(12)).filter(|r| *r > Decimal::ZERO)
}

#[async_trait]
impl RateSource for FakeMarket {
    fn id(&self) -> &'static str {
        "iran_market"
    }
    async fn fetch(&self, base: &str, code: &str) -> Result<Decimal> {
        fake_rate(base, code).ok_or_else(|| unavailable(code, "the fake market has no such rate"))
    }
}

fn unavailable(code: &str, why: &str) -> Error {
    Code::RateMissing.with(
        format!("no live {code} rate: {why}"),
        &[("unit", code.to_string())],
    )
}

/// The live rate of `code` in `base` from the named source (default `er_api`).
pub async fn fetch_live(
    source: Option<&str>,
    base: &str,
    code: &str,
) -> Result<(Decimal, &'static str)> {
    match source.unwrap_or("er_api") {
        "er_api" => Ok((ErApi.fetch(base, code).await?, "er_api")),
        "iran_market" => match IRAN_PROVIDER.get() {
            Some(p) => Ok((p.fetch(base, code).await?, "iran_market")),
            None => Err(Code::Validation.with(
                "the Iranian market source is not configured on this server",
                &[("source", "iran_market".to_string())],
            )),
        },
        other => Err(Code::Validation.with(
            format!("unknown rate source `{other}`"),
            &[("source", other.to_string())],
        )),
    }
}

/// What a document freezes about its foreign amount.
#[derive(Debug, Clone, PartialEq)]
pub struct Frozen {
    /// The base-currency equivalent in base minor units.
    pub base_minor: i128,
    /// Base units per one unit of the currency; `None` when the base amount was typed directly
    /// or the document is in the base currency.
    pub rate: Option<Decimal>,
    /// `base`, `manual`, `table`, `er_api` or `iran_market`.
    pub source: String,
    /// When the rate was taken (UTC, `YYYY-MM-DDTHH:MM:SSZ`).
    pub at: String,
}

/// How far ahead of the server clock a client-sent `rate_at` may be (clock skew).
const RATE_AT_SKEW_SECS: i64 = 300;

/// `rate_at` from a client: an RFC 3339 timestamp, not later than now plus the skew. Stored in the
/// same shape as `now_stamp`.
fn checked_rate_at(t: &str) -> Result<String> {
    let bad =
        |issue: &str, msg: &str| crate::common::field_err(Code::Validation, "rate_at", issue, msg);
    let at = time::OffsetDateTime::parse(t, &time::format_description::well_known::Rfc3339)
        .map_err(|_| bad("rate_at.invalid", "the rate time is not a valid timestamp"))?;
    let limit = time::OffsetDateTime::now_utc() + time::Duration::seconds(RATE_AT_SKEW_SECS);
    if at > limit {
        return Err(bad("rate_at.future", "the rate time is in the future"));
    }
    let at = at.to_offset(time::UtcOffset::UTC);
    Ok(format!(
        "{}T{:02}:{:02}:{:02}Z",
        at.date(),
        at.hour(),
        at.minute(),
        at.second()
    ))
}

/// Now, UTC, as `YYYY-MM-DDTHH:MM:SSZ`.
pub fn now_stamp() -> String {
    let n = time::OffsetDateTime::now_utc();
    format!(
        "{}T{:02}:{:02}:{:02}Z",
        n.date(),
        n.hour(),
        n.minute(),
        n.second()
    )
}

/// A positive rate from the input key `key` (string or number), if present.
pub fn in_rate(input: &Value, key: &str) -> Result<Option<Decimal>> {
    let raw = match &input[key] {
        Value::Null => return Ok(None),
        Value::String(s) if s.trim().is_empty() => return Ok(None),
        Value::String(s) => s.trim().to_string(),
        Value::Number(n) => n.to_string(),
        _ => return Err(bad_rate()),
    };
    let r = raw.parse::<Decimal>().map_err(|_| bad_rate())?;
    if r <= Decimal::ZERO {
        return Err(bad_rate());
    }
    Ok(Some(r))
}

fn bad_rate() -> Error {
    crate::common::field_err(
        Code::Validation,
        "rate",
        "money.rate_positive",
        "the rate must be a number above zero",
    )
}

async fn scale_of(ctx: &Ctx, id: Uuid) -> Result<u32> {
    let r = st::get(ctx, "ledger", "unit", id).await?;
    Ok(r.get("scale").and_then(Value::as_u64).unwrap_or(0) as u32)
}

async fn code_of(ctx: &Ctx, id: Uuid) -> Result<String> {
    let r = st::get(ctx, "ledger", "unit", id).await?;
    Ok(st::str_of(&r, "code").unwrap_or("").to_string())
}

/// `amount` (minor units of a unit with `us` decimals) at `rate`, in base minor units (`bs`).
pub fn convert(amount: i128, us: u32, rate: Decimal, bs: u32) -> Option<i128> {
    let v = Decimal::try_from_i128_with_scale(amount, us)
        .ok()?
        .checked_mul(rate)?
        .checked_mul(Decimal::from(10i64.checked_pow(bs)?))?;
    v.round_dp_with_strategy(0, rust_decimal::RoundingStrategy::MidpointAwayFromZero)
        .to_i128()
        .filter(|b| *b > 0)
}

/// The rate of `unit` on `date` from the company rate table (with the money-changer side).
pub async fn table_rate(
    ctx: &Ctx,
    unit: &str,
    date: &str,
    side: Option<&str>,
) -> Result<Option<Decimal>> {
    let rows: Vec<Value> = company(ctx)
        .await?
        .and_then(|c| c.get("currency_rates").and_then(Value::as_array).cloned())
        .unwrap_or_default();
    Ok(rate_on_side(&rows, unit, date, side))
}

/// Freeze the base equivalent of `amount` (minor units of `unit`). Same unit as the base: the
/// amount itself. Otherwise `base_minor`, a manual `rate`, a live fetch (`live_rate`), or the
/// company rate table, in that order. Missing rate: `RateMissing`.
pub async fn resolve(
    ctx: &Ctx,
    input: &Value,
    unit_id: Uuid,
    unit: &str,
    base: Option<Uuid>,
    amount: i128,
) -> Result<Frozen> {
    let Some(base_id) = base.filter(|b| *b != unit_id) else {
        return Ok(Frozen {
            base_minor: amount,
            rate: None,
            source: "base".into(),
            at: now_stamp(),
        });
    };
    if let Some(b) = in_minor(input, "base_minor").filter(|b| *b > 0) {
        return Ok(Frozen {
            base_minor: b,
            rate: None,
            source: "manual".into(),
            at: now_stamp(),
        });
    }
    let date = in_date(input, "date")?;
    let missing = || {
        Code::RateMissing.with(
            format!("no {unit} rate on {date}; set it in Settings or give base_minor"),
            &[("unit", unit.to_string())],
        )
    };
    let (us, bs) = (scale_of(ctx, unit_id).await?, scale_of(ctx, base_id).await?);
    let (rate, source, at) = if let Some(r) = in_rate(input, "rate")? {
        // a rate that a live tick fetched on the form keeps its source and time
        let src = match in_str(input, "rate_source").filter(|s| !s.is_empty()) {
            None => "manual",
            Some(s) if SOURCES.contains(&s) || s == "manual" || s == "table" => s,
            Some(_) => {
                return Err(crate::common::field_err(
                    Code::Validation,
                    "rate_source",
                    "rate_source.unknown",
                    "the rate source is not one of manual, table, er_api or iran_market",
                ));
            }
        };
        let at = match in_str(input, "rate_at").filter(|s| !s.is_empty()) {
            None => now_stamp(),
            Some(t) => checked_rate_at(t)?,
        };
        (r, src.to_string(), at)
    } else if input["live_rate"].as_bool() == Some(true) {
        let base_code = code_of(ctx, base_id).await?;
        let (r, src) = fetch_live(in_str(input, "rate_source"), &base_code, unit).await?;
        (r, src.to_string(), now_stamp())
    } else {
        let r = table_rate(ctx, unit, &date, in_str(input, "rate_side"))
            .await?
            .ok_or_else(missing)?;
        (r, "table".to_string(), now_stamp())
    };
    let base_minor = convert(amount, us, rate, bs).ok_or_else(missing)?;
    Ok(Frozen {
        base_minor,
        rate: Some(rate),
        source,
        at,
    })
}

/// `sb_money.rate.quote`: the rate a form would use for `unit` on `date`, so the UI can fill the
/// rate field. `live: true` fetches from `source` now; otherwise the company table answers.
/// No rate is `{rate: null}`, never an error, so the form can ask the user to type one.
pub async fn quote(ctx: &Ctx, input: &Value) -> Result<Value> {
    let unit = in_str(input, "unit")
        .ok_or_else(|| {
            crate::common::field_err(Code::Validation, "unit", "field.required", "give the unit")
        })?
        .to_uppercase();
    let base = crate::common::base_unit(ctx).await?;
    let base_code = match base {
        Some(b) => code_of(ctx, b).await?,
        None => String::new(),
    };
    if unit == base_code {
        return Ok(
            json!({ "unit": unit, "base": base_code, "rate": "1", "source": "base",
            "at": now_stamp(), "from": "base" }),
        );
    }
    let date = in_date(input, "date")?;
    if input["live"].as_bool() == Some(true) {
        let (r, src) = fetch_live(in_str(input, "source"), &base_code, &unit).await?;
        return Ok(
            json!({ "unit": unit, "base": base_code, "rate": r.normalize().to_string(),
            "source": src, "at": now_stamp(), "from": "live" }),
        );
    }
    let side = in_str(input, "rate_side");
    Ok(match table_rate(ctx, &unit, &date, side).await? {
        Some(r) => json!({ "unit": unit, "base": base_code, "rate": r.normalize().to_string(),
            "source": "table", "at": now_stamp(), "from": "table" }),
        None => json!({ "unit": unit, "base": base_code, "rate": null,
            "source": null, "at": null, "from": null }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn er_feed_is_inverted() {
        let feed = json!({ "result": "success", "rates": { "AED": 0.5 } });
        assert_eq!(parse_er_feed(&feed, "aed"), Some(Decimal::new(2, 0)));
        assert_eq!(parse_er_feed(&feed, "TRY"), None);
        assert_eq!(parse_er_feed(&json!({ "result": "error" }), "AED"), None);
    }

    #[test]
    fn fake_market_crosses_through_usd() {
        let r = fake_rate("IQD", "AED").unwrap();
        assert!(r > Decimal::from(356) && r < Decimal::from(357));
        assert_eq!(fake_rate("USD", "ZZZ"), None);
        assert_eq!(fake_rate("USD", "USD"), Some(Decimal::ONE));
    }

    #[test]
    fn convert_rounds_half_away() {
        // 10.00 AED at 356.70525 into IQD (scale 0)
        assert_eq!(convert(1000, 2, Decimal::new(35670525, 5), 0), Some(3567));
        assert_eq!(convert(0, 2, Decimal::ONE, 0), None);
    }
    #[test]
    fn tiny_rates_keep_precision_and_huge_rates_do_not_panic() {
        // 1 IRR-like unit worth 1/620000 base: 6 dp would give 0.000002 (24% off)
        let feed = json!({ "result": "success", "rates": { "XXX": 620000 } });
        let r = parse_er_feed(&feed, "XXX").unwrap();
        assert!(r < Decimal::new(17, 7) && r > Decimal::new(16, 7), "{r}");
        // an absurd client-supplied rate must yield None, never a panic
        assert_eq!(convert(i128::MAX / 4, 2, Decimal::MAX, 3), None);
        assert_eq!(convert(100, 2, Decimal::MAX, 2), None);
    }
}
