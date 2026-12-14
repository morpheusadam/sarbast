//! Currency exchange: a transfer between accounts of different units, and the position it leaves.
//! Foreign money leaves at its average cost; selling it for the base unit books the difference
//! as exchange gain or loss. Both legs go through the clearing account so every unit balances.

use std::collections::HashSet;

use sarbast_posting::{AccountRef, LineDraft, keys, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::{Error, Result};
use uuid::Uuid;

use crate::common::*;

/// A chart account for exchange, created on first use.
pub(crate) async fn account(
    ctx: &Ctx,
    key: &str,
    code: &str,
    name: &str,
    typ: &str,
) -> Result<Uuid> {
    let filter = json!({ "system_key": key });
    if let Some(r) = st::find_one(ctx, "ledger", "account", filter.clone()).await? {
        return st::id_of(&r);
    }
    let rec = st::rec(json!({ "code": code, "name": name, "type": typ,
                              "system_key": key, "active": true }));
    match st::create(ctx, "ledger", "account", &rec, &[]).await {
        Ok(r) => st::id_of(&r),
        Err(e) if st::is_duplicate(&e) => {
            match st::find_one(ctx, "ledger", "account", filter).await? {
                Some(r) => st::id_of(&r),
                None => Err(e),
            }
        }
        Err(e) => Err(e),
    }
}

/// The currency exchange clearing account, created on first use.
pub async fn fx_clearing(ctx: &Ctx) -> Result<Uuid> {
    account(
        ctx,
        keys::FX_CLEARING,
        "FX-1001",
        "Currency exchange clearing",
        "asset",
    )
    .await
}

/// `amount * num / den`, rounded half up.
fn ratio(amount: i128, num: i128, den: i128) -> Result<i128> {
    amount
        .checked_mul(num)
        .and_then(|v| v.checked_add(den / 2))
        .map(|v| v / den)
        .ok_or_else(Error::internal)
}

/// What `amount` of a foreign unit held on `account` cost in the base unit (average cost); the
/// part not held is valued at `rest` per `amount`. None when nothing is held.
async fn cost_of(
    ctx: &Ctx,
    account: Uuid,
    unit: Uuid,
    amount: i128,
    rest: i128,
) -> Result<Option<i128>> {
    let held = ledger_balance(ctx, account, unit).await?;
    let cost = ledger_base_balance(ctx, account, unit).await?;
    if held <= 0 || cost <= 0 {
        return Ok(None);
    }
    if amount <= held {
        return ratio(amount, cost, held).map(Some);
    }
    Ok(Some(cost + ratio(amount - held, rest, amount)?))
}

/// One side of an exchange.
pub struct Leg<'a> {
    pub account: Uuid,
    pub unit: Uuid,
    pub code: &'a str,
    pub amount: i128,
}

/// The lines of an exchange: `from` gives, `to` receives. `base_minor` is the caller's base value
/// for two foreign units with no holdings to value from.
pub async fn lines(
    ctx: &Ctx,
    from: Leg<'_>,
    to: Leg<'_>,
    base: Option<Uuid>,
    base_code: &str,
    base_minor: Option<i128>,
) -> Result<Vec<LineDraft>> {
    let clearing = account(
        ctx,
        keys::FX_CLEARING,
        "FX-1001",
        "Currency exchange clearing",
        "asset",
    )
    .await?;
    let (from_value, to_value) = if Some(from.unit) == base {
        (from.amount, from.amount)
    } else if Some(to.unit) == base {
        let cost = cost_of(ctx, from.account, from.unit, from.amount, to.amount).await?;
        (cost.unwrap_or(to.amount), to.amount)
    } else {
        let cost = cost_of(
            ctx,
            from.account,
            from.unit,
            from.amount,
            base_minor.unwrap_or(0),
        )
        .await?;
        let v = cost.or(base_minor).ok_or_else(|| {
            field_err(
                sarbast_posting::Code::RateMissing,
                "base_minor",
                "money.rate_missing",
                "give the value in the base unit",
            )
        })?;
        (v, v)
    };
    let mut out = vec![
        LineDraft::cr(AccountRef::Id(from.account), from.code, from.amount).with_base(from_value),
        LineDraft::dr(AccountRef::Id(clearing), from.code, from.amount).with_base(from_value),
        LineDraft::dr(AccountRef::Id(to.account), to.code, to.amount).with_base(to_value),
        LineDraft::cr(AccountRef::Id(clearing), to.code, to.amount).with_base(to_value),
    ];
    let gain = to_value - from_value;
    if gain != 0 {
        let fx = account(
            ctx,
            keys::FX_GAIN_LOSS,
            "FX-4001",
            "Exchange gain and loss",
            "income",
        )
        .await?;
        let (fx, cl) = (AccountRef::Id(fx), AccountRef::Id(clearing));
        out.push(if gain > 0 {
            LineDraft::cr(fx, base_code, gain)
        } else {
            LineDraft::dr(fx, base_code, -gain)
        });
        out.push(if gain > 0 {
            LineDraft::dr(cl, base_code, gain)
        } else {
            LineDraft::cr(cl, base_code, -gain)
        });
    }
    Ok(out)
}

/// `sb_money.exchange.position`: the foreign money held on cash and bank accounts with its
/// average cost, and the exchange gain realised so far.
pub async fn position(ctx: &Ctx) -> Result<Value> {
    let Some(base) = base_unit(ctx).await? else {
        return Ok(json!({ "positions": [], "realised": money("", 0) }));
    };
    let mut units = Units::default();
    let base_code = units.code(ctx, base).await?;
    let mut seen = HashSet::new();
    let mut sums: std::collections::BTreeMap<String, (Uuid, i128, i128)> = Default::default();
    for r in st::list_all(ctx, APP, "cash_account", None, &["name"]).await? {
        let a = cash_acc(ctx, Some(st::id_of(&r)?), "id").await?;
        let (Some(l), Some(u)) = (a.ledger, a.unit_id) else {
            continue;
        };
        if u == base || !seen.insert((l, u)) {
            continue;
        }
        let e = sums.entry(a.unit.clone()).or_insert((u, 0, 0));
        e.1 += ledger_balance(ctx, l, u).await?;
        e.2 += ledger_base_balance(ctx, l, u).await?;
    }
    let mut positions = Vec::new();
    for (code, (u, held, cost)) in sums {
        if held == 0 && cost == 0 {
            continue;
        }
        let unit = st::get(ctx, "ledger", "unit", u).await?;
        let scale = u32::try_from(st::minor_of(&unit, "scale"))
            .unwrap_or(0)
            .min(12);
        let rate = if held > 0 {
            ratio(cost, 10i128.pow(scale), held)?
        } else {
            0
        };
        positions.push(json!({
            "unit": code,
            "held": money(&code, held),
            "cost": money(&base_code, cost),
            "rate": money(&base_code, rate),
        }));
    }
    let realised = match st::find_one(
        ctx,
        "ledger",
        "account",
        json!({ "system_key": keys::FX_GAIN_LOSS }),
    )
    .await?
    {
        Some(r) => -ledger_balance(ctx, st::id_of(&r)?, base).await?,
        None => 0,
    };
    Ok(json!({ "positions": positions, "realised": money(&base_code, realised) }))
}
