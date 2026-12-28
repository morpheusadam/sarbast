//! `sb_gold.box.status`: the cash-box status (TP-032/033/153). Money by account and unit, metal on
//! hand and with parties, and the weight result: metal profit + money profit at the 21k rate.

use sarbast_posting::{Mode, div_round, inventory, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::common::{
    XAU, account_id, base_code, grams, in_date, in_str, key_balance, money, parse_minor, purity,
};
use crate::{rates, stock};

/// Balances of every cash and bank account, per unit: (id, name, kind, unit code, debit - credit).
async fn money_rows(
    ctx: &Ctx,
    to: &str,
) -> Result<Vec<(uuid::Uuid, String, &'static str, String, i128)>> {
    let mut kinds: std::collections::BTreeMap<uuid::Uuid, &'static str> = Default::default();
    // every box and bank is listed, a quiet one at zero: (ledger account, name, unit)
    let mut boxes = Vec::new();
    for a in st::list_all(ctx, "money", "cash_account", None, &["code"]).await? {
        if let Some(id) = st::uuid_of(&a, "account") {
            let bank = st::str_of(&a, "kind") == Some("bank");
            kinds.insert(id, if bank { "bank" } else { "cash" });
            let name = st::str_of(&a, "name").unwrap_or_default().to_string();
            boxes.push((id, name, st::uuid_of(&a, "unit")));
        }
    }
    for key in ["cash", "bank"] {
        if let Some(id) = account_id(ctx, key).await? {
            kinds.entry(id).or_insert(key);
        }
    }
    let mut tx = sql::read_tx(ctx).await?;
    let a = sql::table(ctx, "ledger", "account")?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select a.id, a.name, u.code, sum(l.debit_minor - l.credit_minor)::text as b \
         from {l} l join {e} e on e.id = l.entry join {a} a on a.id = l.account \
         join {u} u on u.id = l.unit \
         where l.account = any($1) and e.state in {} and e.\"date\" <= $2::date \
         group by a.id, a.code, a.name, u.code order by a.code, u.code",
        sql::COUNTED_STATES
    )))
    .bind(kinds.keys().copied().collect::<Vec<_>>())
    .bind(to)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let id: uuid::Uuid = sqlx::Row::try_get(&r, "id")?;
        let name: Option<String> = sqlx::Row::try_get(&r, "name")?;
        let unit: String = sqlx::Row::try_get(&r, "code")?;
        let b: String = sqlx::Row::try_get(&r, "b")?;
        let kind = kinds.get(&id).copied().unwrap_or("cash");
        // the box's own name, as the cashier knows it, over its chart line's
        let name = boxes
            .iter()
            .find(|x| x.0 == id)
            .map_or_else(|| name.unwrap_or_default(), |x| x.1.clone());
        out.push((id, name, kind, unit, parse_minor(&b)?));
    }
    for (id, name, unit) in boxes {
        if out.iter().any(|r| r.0 == id) {
            continue;
        }
        let code = match unit {
            Some(u) => st::str_of(&st::get(ctx, "ledger", "unit", u).await?, "code")
                .unwrap_or_default()
                .to_string(),
            None => base_code(ctx).await?,
        };
        let kind = kinds.get(&id).copied().unwrap_or("cash");
        out.push((id, name, kind, code, 0));
    }
    Ok(out)
}

/// The calendar day before an ISO date, `None` for an unparsable or the epoch-start sentinel.
fn day_before(date: &str) -> Option<String> {
    let mut it = date.split('-').filter_map(|p| p.parse::<i32>().ok());
    let (y, m, d) = (it.next()?, it.next()?, it.next()?);
    if y <= 1900 {
        return None;
    }
    let month = time::Month::try_from(u8::try_from(m).ok()?).ok()?;
    let day = time::Date::from_calendar_date(y, month, u8::try_from(d).ok()?)
        .ok()?
        .previous_day()?;
    Some(format!(
        "{:04}-{:02}-{:02}",
        day.year(),
        u8::from(day.month()),
        day.day()
    ))
}

/// Income minus expense in the period: (money in base minor units, metal in fine mg).
async fn profit(ctx: &Ctx, from: &str, to: &str) -> Result<(i128, i128)> {
    let mut tx = sql::read_tx(ctx).await?;
    let a = sql::table(ctx, "ledger", "account")?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let row = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select coalesce(sum(l.base_credit_minor - l.base_debit_minor) \
                    filter (where u.kind::text = 'currency'), 0)::text as m, \
                coalesce(sum(l.credit_minor - l.debit_minor) filter (where u.code = $3), 0)::text as g \
         from {l} l join {e} e on e.id = l.entry join {a} a on a.id = l.account \
         join {u} u on u.id = l.unit \
         where a.type::text in ('income', 'expense') and e.state in {} \
           and e.\"date\" >= $1::date and e.\"date\" <= $2::date",
        sql::COUNTED_STATES
    )))
    .bind(from)
    .bind(to)
    .bind(XAU)
    .fetch_one(tx.conn())
    .await?;
    tx.commit().await?;
    let m: String = sqlx::Row::try_get(&row, "m")?;
    let g: String = sqlx::Row::try_get(&row, "g")?;
    Ok((parse_minor(&m)?, parse_minor(&g)?))
}

/// `gold.box.status {from?, to?}`: balances as of `to`, the weight result of `from..to`.
pub async fn status(ctx: &Ctx, input: &Value) -> Result<Value> {
    let from = match in_str(input, "from") {
        Some(_) => in_date(ctx, input, "from").await?,
        None => "1900-01-01".to_string(),
    };
    let to = in_date(ctx, input, "to").await?;
    // without a `to`, every counted document is in, as on the money account list
    let until = match in_str(input, "to") {
        Some(_) => to.clone(),
        None => "9999-12-31".to_string(),
    };
    let base = base_code(ctx).await?;
    let p = purity(ctx).await?;

    let accounts: Vec<Value> = money_rows(ctx, &until)
        .await?
        .into_iter()
        .map(|(id, name, kind, unit, b)| {
            json!({ "account_id": id, "name": name, "kind": kind, "balance": money(&unit, b) })
        })
        .collect();

    let on_hand = key_balance(ctx, "gold_stock", XAU, None).await?;
    let karats: Vec<Value> = stock::stock_by_karat(ctx)
        .await?
        .into_iter()
        .map(|(k, w, n)| json!({ "karat": k, "weight": grams(w), "pieces": n }))
        .collect();
    let (mut owed_us, mut we_owe) = (0, 0);
    for (_, fine, _) in stock::unfixed(ctx).await? {
        if fine > 0 {
            owed_us += fine;
        } else {
            we_owe -= fine;
        }
    }

    let (income_less_expense, weighed) = profit(ctx, &from, &until).await?;
    // the ledger expenses gold purchases and holds metal only as weight, so the change in the value
    // of the metal (on hand, owed, opening; D16) is added: the real gross profit (F37, F76)
    let closing = inventory::holding(ctx, Some(&until)).await?.net();
    let opening = match day_before(&from) {
        Some(d) => inventory::holding(ctx, Some(&d)).await?.net(),
        None => 0,
    };
    let money_profit = income_less_expense + closing - opening;
    let gold_profit = weighed + crate::coin::profit_fine(ctx, &from, &until).await?;
    let rate = rates::history(ctx)
        .await?
        .iter()
        .rfind(|h| st::str_of(h, "date").is_some_and(|d| d <= to.as_str()))
        .map(|h| st::minor_of(h, "sell_21_minor"))
        .filter(|r| *r > 0);
    let gold_21 = p.as_ref_karat(gold_profit);
    // `rate` is money per gram of 21k, so the money buys `money / rate` grams. The weight result
    // counts the metal by weight, so it takes the money without the value of that same metal.
    let total_21 = rate.map(|r| gold_21 + div_round(income_less_expense * 1000, r, Mode::HalfUp));

    let bulk = stock::bulk_21(ctx).await?;
    // realised exchange gain (loss when negative) of the whole book to `until`: the gain account
    // is credit-natured, so the gain is minus its debit-less-credit balance
    let fx_gain_loss = -key_balance(ctx, "fx_gain_loss", &base, None).await?;
    // `*_21` keys keep their names; `*_ref` aliases tell the same weights in the settings' reference karat.
    Ok(json!({
        "to": to,
        "money": accounts,
        "ref_karat": p.ref_karat,
        "stock_21": grams(p.as_ref_karat(on_hand)),
        "stock_ref": grams(p.as_ref_karat(on_hand)),
        "tags_by_karat": karats,
        "bulk_21": grams(bulk),
        "bulk_ref": grams(bulk),
        "owed_to_us_21": grams(p.as_ref_karat(owed_us)),
        "owed_to_us_ref": grams(p.as_ref_karat(owed_us)),
        "we_owe_21": grams(p.as_ref_karat(we_owe)),
        "we_owe_ref": grams(p.as_ref_karat(we_owe)),
        "money_profit": money(&base, money_profit),
        "money_net": money(&base, income_less_expense),
        "fx_gain_loss": money(&base, fx_gain_loss),
        "gold_profit_21": grams(gold_21),
        "gold_profit_ref": grams(gold_21),
        "rate_21": rate.map(|r| money(&base, r)),
        "rate_ref": rate.map(|r| money(&base, r)),
        "result_21": total_21.map(grams),
        "result_ref": total_21.map(grams),
    }))
}
