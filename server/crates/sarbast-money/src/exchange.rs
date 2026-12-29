//! Currency exchange: a transfer between accounts of different units, and the position it leaves.
//! Foreign money leaves at its average cost; selling it for the base unit books the difference
//! as exchange gain or loss. Both legs go through the clearing account so every unit balances.

use std::collections::HashSet;

use sarbast_posting::{AccountRef, Code, EntryDraft, LineDraft, keys, post, st};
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
    let name = system_name(ctx, key, name).await;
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
pub async fn cost_of(
    ctx: &Ctx,
    account: Uuid,
    unit: Uuid,
    amount: i128,
    rest: i128,
) -> Result<Option<i128>> {
    // two deals at once must not both take the cost of the same holdings
    sarbast_posting::sql::hold(ctx, &format!("cost:{account}:{unit}"), true).await?;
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

/// The exchange gain (or loss, when negative) as a pair of base-unit lines through the clearing
/// account; nothing when there is no difference.
pub async fn gain_lines(
    ctx: &Ctx,
    clearing: Uuid,
    gain: i128,
    base_code: &str,
) -> Result<Vec<LineDraft>> {
    if gain == 0 {
        return Ok(Vec::new());
    }
    let fx = account(
        ctx,
        keys::FX_GAIN_LOSS,
        "FX-4001",
        "Exchange gain and loss",
        "income",
    )
    .await?;
    let (fx, cl) = (AccountRef::Id(fx), AccountRef::Id(clearing));
    Ok(if gain > 0 {
        vec![
            LineDraft::cr(fx, base_code, gain),
            LineDraft::dr(cl, base_code, gain),
        ]
    } else {
        vec![
            LineDraft::dr(fx, base_code, -gain),
            LineDraft::cr(cl, base_code, -gain),
        ]
    })
}

/// The credit side of a payment out of a foreign-unit box worth `value` in the base unit at the
/// document rate (FAM-4, D2): the box gives up `amount` at its average cost, so its base balance
/// clears, and the difference to `value` is the realised exchange gain or loss. Returns the lines
/// that stand in for the single box credit, balanced in every unit and in base. The box credit
/// stays one plain line when the cost equals the value, or when the unit is the base unit.
#[allow(clippy::too_many_arguments)]
pub async fn relieve(
    ctx: &Ctx,
    account: Uuid,
    unit: Uuid,
    code: &str,
    amount: i128,
    value: i128,
    base: Option<Uuid>,
    base_code: &str,
) -> Result<Vec<LineDraft>> {
    let plain = || LineDraft::cr(AccountRef::Id(account), code, amount).with_base(value);
    if base.is_none() || Some(unit) == base {
        return Ok(vec![plain()]);
    }
    let cost = cost_of(ctx, account, unit, amount, value)
        .await?
        .unwrap_or(value);
    if cost == value {
        return Ok(vec![plain()]);
    }
    let clearing = fx_clearing(ctx).await?;
    let cl = AccountRef::Id(clearing);
    let mut out = vec![
        LineDraft::cr(cl.clone(), code, amount).with_base(value),
        LineDraft::dr(cl, code, amount).with_base(cost),
        LineDraft::cr(AccountRef::Id(account), code, amount).with_base(cost),
    ];
    out.extend(gain_lines(ctx, clearing, value - cost, base_code).await?);
    Ok(out)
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
    out.extend(gain_lines(ctx, clearing, to_value - from_value, base_code).await?);
    Ok(out)
}

/// What `party` carries on its receivable and payable lines in `unit`: the unit balance and the
/// base value riding on it (debit positive).
pub async fn party_carried(ctx: &Ctx, party: Uuid, unit: Uuid) -> Result<(i128, i128)> {
    carried_on(ctx, party, unit, &[keys::AR, keys::AP]).await
}

async fn carried_on(ctx: &Ctx, party: Uuid, unit: Uuid, on: &[&str]) -> Result<(i128, i128)> {
    use sarbast_posting::sql;
    let mut tx = sql::read_tx(ctx).await?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let a = sql::table(ctx, "ledger", "account")?;
    let row = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select coalesce(sum(l.debit_minor - l.credit_minor), 0)::text as u, \
                coalesce(sum(l.base_debit_minor - l.base_credit_minor), 0)::text as b \
         from {l} l join {e} e on e.id = l.entry join {a} a on a.id = l.account \
         where l.party = $1 and l.unit = $2 and a.system_key in ('{}') and e.state in {}",
        on.join("', '"),
        sql::COUNTED_STATES
    )))
    .bind(party)
    .bind(unit)
    .fetch_one(tx.conn())
    .await?;
    let u: String = sqlx::Row::try_get(&row, "u")?;
    let b: String = sqlx::Row::try_get(&row, "b")?;
    tx.commit().await?;
    Ok((parse_minor(&u)?, parse_minor(&b)?))
}

/// A foreign debt that is paid off must be worth nothing: what a void or an edit left of the base
/// value on a party account with no units goes to the exchange gain or loss. `source` names the
/// change that left it.
pub async fn clear_residue(
    ctx: &Ctx,
    party: Uuid,
    unit: Uuid,
    date: &str,
    source: &str,
) -> Result<()> {
    let mut units = Units::default();
    let code = units.code(ctx, unit).await?;
    let Some(base) = base_unit(ctx).await?.filter(|b| *b != unit) else {
        return Ok(());
    };
    let base_code = units.code(ctx, base).await?;
    for key in [keys::AR, keys::AP] {
        let (held, value) = carried_on(ctx, party, unit, &[key]).await?;
        if held != 0 || value == 0 {
            continue;
        }
        let clearing = fx_clearing(ctx).await?;
        let cl = || AccountRef::Id(clearing);
        let on = || AccountRef::key(key);
        // one minor unit out and back, at two base values that differ by what is left
        let new = (1 - value).max(1);
        let old = value + new;
        let mut lines = vec![
            LineDraft::dr(on(), &code, 1).with_base(new).party(party),
            LineDraft::cr(cl(), &code, 1).with_base(new),
            LineDraft::cr(on(), &code, 1).with_base(old).party(party),
            LineDraft::dr(cl(), &code, 1).with_base(old),
        ];
        lines.extend(gain_lines(ctx, clearing, -value, &base_code).await?);
        post(
            ctx,
            EntryDraft {
                date: date.to_string(),
                memo: format!("exchange difference of a settled {code} balance"),
                source_kind: "money.fx_residue".into(),
                source_id: source.to_string(),
                purpose: key.into(),
                number: None,
                lines,
                rate: None,
            },
        )
        .await?;
    }
    Ok(())
}

/// `value` base minor units (`bs` decimals) told in a unit (`us` decimals) at `rate` base per
/// unit, rounded half away from zero; None when it rounds to nothing.
pub fn unconvert(value: i128, bs: u32, rate: rust_decimal::Decimal, us: u32) -> Option<i128> {
    use rust_decimal::prelude::ToPrimitive;
    let v = rust_decimal::Decimal::try_from_i128_with_scale(value, bs)
        .ok()?
        .checked_div(rate)?
        .checked_mul(rust_decimal::Decimal::from(10i64.checked_pow(us)?))?;
    v.round_dp_with_strategy(0, rust_decimal::RoundingStrategy::MidpointAwayFromZero)
        .to_i128()
        .filter(|s| *s > 0)
}

/// The unit a document settles the party's balance in, when it is not the unit the money moves
/// in (`settle_unit` code or `settle_unit_id`): its id, code and the amount `s` in it. `s` is
/// told (`settle_minor`) or the document value at the rate of that unit (`settle_rate`, else the
/// company table). None when the money settles its own unit.
pub async fn settle_target(
    ctx: &Ctx,
    input: &Value,
    date: &str,
    box_code: &str,
    value: i128,
    base: Option<Uuid>,
) -> Result<Option<(Uuid, String, i128)>> {
    let bad = |m: &str| field_err(Code::Validation, "settle_unit", "validation", m);
    let id = if let Some(id) = in_uuid(input, "settle_unit_id") {
        id
    } else if let Some(code) = in_str(input, "settle_unit").filter(|c| !c.is_empty()) {
        st::find_one(ctx, "ledger", "unit", json!({ "code": code }))
            .await?
            .and_then(|r| st::id_of(&r).ok())
            .ok_or_else(|| bad("unknown currency"))?
    } else {
        return Ok(None);
    };
    let rec = st::get(ctx, "ledger", "unit", id).await?;
    let code = st::str_of(&rec, "code").unwrap_or("").to_string();
    if code == box_code {
        return Ok(None);
    }
    let us = rec.get("scale").and_then(Value::as_u64).unwrap_or(0) as u32;
    if let Some(s) = in_minor(input, "settle_minor").filter(|s| *s > 0) {
        return Ok(Some((id, code, s)));
    }
    if Some(id) == base {
        return Ok(Some((id, code, value)));
    }
    let base_id = base.ok_or_else(|| bad("the company has no base unit"))?;
    let one = 10i128.pow(us);
    let f = crate::rates::resolve(ctx, &settle_query(input, date), id, &code, base, one).await?;
    let bs = crate::rates::scale_of(ctx, base_id).await?;
    let s = f
        .rate
        .and_then(|r| unconvert(value, bs, r, us))
        .ok_or_else(|| {
            field_err(
                Code::RateMissing,
                "settle_rate",
                "money.rate_missing",
                "the rate of the settled currency is missing",
            )
        })?;
    Ok(Some((id, code, s)))
}

/// The rate inputs of the settled unit, as [`crate::rates::resolve`] reads them.
fn settle_query(input: &Value, date: &str) -> Value {
    json!({
        "date": date,
        "rate": input.get("settle_rate"),
        "rate_source": input.get("settle_rate_source"),
        "rate_at": input.get("settle_rate_at"),
        "accept_stale": input.get("accept_stale"),
    })
}

/// The rate of a settled foreign unit: the typed one, else the company table. None for the base
/// unit, or when a told amount needed no rate and there is none.
pub async fn settle_rate(
    ctx: &Ctx,
    input: &Value,
    date: &str,
    id: Uuid,
    code: &str,
    base: Option<Uuid>,
) -> Result<Option<String>> {
    if Some(id) == base {
        return Ok(None);
    }
    let one = 10i128.pow(crate::rates::scale_of(ctx, id).await?);
    let q = settle_query(input, date);
    match crate::rates::resolve(ctx, &q, id, code, base, one).await {
        Ok(f) => Ok(f.rate.map(sarbast_posting::fx::rate_text)),
        Err(e) if crate::common::is_code(&e, Code::RateMissing) => Ok(None),
        Err(e) => Err(e),
    }
}

/// A payment or receipt in one unit that settles a party's balance in another (D7).
pub struct Cross<'a> {
    pub receipt: bool,
    pub party: Uuid,
    pub counter: &'a str,
    pub box_code: &'a str,
    pub amount: i128,
    pub value: i128,
    pub s_unit: Uuid,
    pub s_code: &'a str,
    pub s: i128,
    pub base_code: &'a str,
    pub value_date: Option<&'a str>,
}

/// The conversion line (D7): the box side already carries `amount` of the box unit worth `value`
/// in base; these lines take it through the exchange clearing account into `s` of the party's
/// unit at the base value the party's balance carries. The difference to `value` is the realised
/// exchange gain or loss. Balanced in every unit and in base. A foreign debt paid in its own
/// currency at another rate than it was booked at is the same case with one unit on both sides.
pub async fn settle_across(ctx: &Ctx, c: Cross<'_>) -> Result<Vec<LineDraft>> {
    let clearing = fx_clearing(ctx).await?;
    let cl = || AccountRef::Id(clearing);
    let (bal, cost) = party_carried(ctx, c.party, c.s_unit).await?;
    let (bal, cost) = if c.receipt {
        (bal, cost)
    } else {
        (-bal, -cost)
    };
    let carried = if c.s_code == c.base_code {
        // an amount of the base unit is its own value, also above what the party owes
        c.s
    } else if bal > 0 && cost > 0 {
        if c.s <= bal {
            ratio(c.s, cost, bal)?
        } else {
            cost + ratio(c.s - bal, c.value, c.s)?
        }
    } else {
        c.value
    };
    let b = if carried > 0 { carried } else { c.value };
    let mut party = if c.receipt {
        LineDraft::cr(AccountRef::key(c.counter), c.s_code, c.s)
    } else {
        LineDraft::dr(AccountRef::key(c.counter), c.s_code, c.s)
    }
    .with_base(b)
    .party(c.party);
    if let Some(d) = c.value_date {
        party = party.value_date(d);
    }
    if c.s_code == c.box_code && b == c.value {
        // same currency, same value: the party line faces the box directly
        return Ok(vec![party]);
    }
    let (box_side, s_side) = if c.receipt {
        (
            LineDraft::cr(cl(), c.box_code, c.amount).with_base(c.value),
            LineDraft::dr(cl(), c.s_code, c.s).with_base(b),
        )
    } else {
        (
            LineDraft::dr(cl(), c.box_code, c.amount).with_base(c.value),
            LineDraft::cr(cl(), c.s_code, c.s).with_base(b),
        )
    };
    let mut out = vec![box_side, s_side, party];
    let gain = if c.receipt { c.value - b } else { b - c.value };
    out.extend(gain_lines(ctx, clearing, gain, c.base_code).await?);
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
