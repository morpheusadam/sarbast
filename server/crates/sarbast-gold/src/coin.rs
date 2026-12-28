//! Coins and bars (سکه و شمش): a catalogue with prices, and documents counted by number. Each coin
//! has its own ledger unit, so stock and the coins held for or by a party are plain balances.

use sarbast_posting::posting::reverse;
use sarbast_posting::{AccountRef, LineDraft, Mode, div_round, modules, records, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::{
    APP, COIN_MOVE, account_id, balance, base_code, ensure_books, field_err, grams, in_date,
    in_int, in_minor, in_str, in_uuid, mg_of, money, party, party_balances, party_names, post_doc,
    purity, replay, today, unit_id,
};

/// `gold.coin.save {id?, name, weight, purity, buy_minor, sell_minor, hidden?}`: add or change a
/// coin or bar; `{id}`.
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let name = in_str(input, "name")
        .ok_or_else(|| field_err("name", "required", "the coin needs a name"))?;
    let weight = mg_of(input.get("weight"))
        .filter(|w| *w > 0)
        .ok_or_else(|| {
            field_err(
                "weight",
                "gold.coin.weight",
                "the weight must be above zero",
            )
        })?;
    let basis = purity(ctx).await?.bp(24);
    let bp = crate::assay::purity_bp(input, "purity", basis)?;
    let price = |k: &str| {
        in_minor(input, k)
            .filter(|p| *p >= 0)
            .ok_or_else(|| field_err(k, "validation", "bad amount"))
    };
    let mut rec = json!({
        "name": name,
        "weight_mg": st::minor_json(weight),
        "purity_bp": bp,
        "buy_minor": st::minor_json(price("buy_minor")?),
        "sell_minor": st::minor_json(price("sell_minor")?),
        "hidden": input.get("hidden").and_then(Value::as_bool).unwrap_or(false),
    });
    // left alone when the caller does not send them (the price screen saves prices only)
    for (k, allowed) in [
        ("metal", &["gold", "platinum", "silver"][..]),
        ("kind", &["coin", "bar"][..]),
        (
            "coin_type",
            &["", "full_old", "full_new", "half", "quarter", "gram"][..],
        ),
    ] {
        if let Some(v) = input.get(k).and_then(Value::as_str) {
            if !allowed.contains(&v) {
                return Err(field_err(k, "validation", "unknown value"));
            }
            rec[k] = json!(v);
        }
    }
    if let Some(v) = input.get("hide_in_split").and_then(Value::as_bool) {
        rec["hide_in_split"] = json!(v);
    }
    let id = match in_uuid(input, "id") {
        Some(id) => {
            let old = st::get(ctx, APP, "coin", id).await?;
            st::update(
                ctx,
                APP,
                "coin",
                id,
                st::version_of(&old),
                &st::rec(rec),
                &[],
            )
            .await?;
            id
        }
        None => {
            // the coin accounts must exist before the first document
            ensure_books(ctx).await?;
            // unit codes are 20 characters at most; the tail of the id is the random part
            let tail = Uuid::now_v7().simple().to_string();
            let code = format!("COIN-{}", &tail[tail.len() - 12..]);
            st::create(
                ctx,
                "ledger",
                "unit",
                &st::rec(json!({ "code": code, "name": name, "kind": "commodity", "scale": 0 })),
                &[],
            )
            .await
            .map_err(sarbast_posting::errors::map_store)?;
            rec["unit_code"] = json!(code);
            st::id_of(&st::create(ctx, APP, "coin", &st::rec(rec), &[]).await?)?
        }
    };
    Ok(json!({ "id": id }))
}

fn dr(account: &str, unit: &str, amount: i128) -> LineDraft {
    LineDraft::dr(AccountRef::key(account), unit, amount)
}

fn cr(account: &str, unit: &str, amount: i128) -> LineDraft {
    LineDraft::cr(AccountRef::key(account), unit, amount)
}

async fn count(ctx: &Ctx, key: &str, unit: &str) -> Result<i128> {
    match (account_id(ctx, key).await?, unit_id(ctx, unit).await?) {
        (Some(a), Some(u)) => balance(ctx, a, u, None).await,
        _ => Ok(0),
    }
}

/// Weighted average cost of a coin: (money, count) over its live buy and opening documents.
fn coin_cost(moves: &[serde_json::Map<String, Value>], coin: &str) -> (i128, i128) {
    moves
        .iter()
        .filter(|m| {
            st::str_of(m, "coin") == Some(coin)
                && st::str_of(m, "state") != Some("void")
                && matches!(st::str_of(m, "side"), Some("buy" | "opening"))
                && st::minor_of(m, "price_minor") > 0
        })
        .fold((0, 0), |a, m| {
            let q = i128::from(st::int_of(m, "qty").unwrap_or(0));
            (a.0 + st::minor_of(m, "price_minor") * q, a.1 + q)
        })
}
/// `gold.coin.list`: the catalogue with the count on hand and who holds or is owed each coin
/// (positive = they owe us).
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let base = base_code(ctx).await?;
    let recs = st::list_all(ctx, APP, "coin", None, &["name"]).await?;
    let held = account_id(ctx, "coin_party").await?;
    let moves = st::list_all(ctx, APP, "coin_move", None, &[]).await?;
    let mut out = Vec::with_capacity(recs.len());
    for r in &recs {
        let unit = st::str_of(r, "unit_code").unwrap_or("");
        let rows = match (held, unit_id(ctx, unit).await?) {
            (Some(a), Some(u)) => party_balances(ctx, a, u).await?,
            _ => Vec::new(),
        };
        let ids: Vec<Uuid> = rows.iter().map(|r| r.0).collect();
        let names = party_names(ctx, &ids).await?;
        let holders: Vec<Value> = rows
            .iter()
            .filter(|r| r.1 != 0)
            .map(|r| json!({ "party_id": r.0, "party": names.get(&r.0), "count": r.1 }))
            .collect();
        let bp = st::int_of(r, "purity_bp").unwrap_or(0);
        let (cost_total, cost_qty) = coin_cost(&moves, &st::id_of(r)?.to_string());
        let stock = count(ctx, "coin_stock", unit).await?;
        let unit_cost = if cost_qty > 0 {
            div_round(cost_total, cost_qty, Mode::HalfUp)
        } else {
            0
        };
        out.push(json!({
            "id": st::id_of(r)?,
            "name": st::str_of(r, "name").unwrap_or(""),
            "weight": grams(st::minor_of(r, "weight_mg")),
            "purity": format!("{}.{}", bp / 10, bp % 10),
            "buy": money(&base, st::minor_of(r, "buy_minor")),
            "sell": money(&base, st::minor_of(r, "sell_minor")),
            "hidden": st::bool_of(r, "hidden"),
            "metal": st::str_of(r, "metal").unwrap_or("gold"),
            "kind": st::str_of(r, "kind").unwrap_or("coin"),
            "coin_type": st::str_of(r, "coin_type").unwrap_or(""),
            "hide_in_split": st::bool_of(r, "hide_in_split"),
            "item_code": st::str_of(r, "item_code").unwrap_or(""),
            "stock": stock,
            "unit_cost": (unit_cost > 0).then(|| money(&base, unit_cost)),
            "stock_value": (unit_cost > 0).then(|| money(&base, unit_cost * stock)),
            "holders": holders,
        }));
    }
    Ok(Value::Array(out))
}

/// Report `coin_count`: per coin the count on hand, its moving cost and stock value, and how
/// many parties hold or owe it, with the counts and value totalled.
pub async fn count_report(ctx: &Ctx) -> Result<Value> {
    let base = base_code(ctx).await?;
    let list = list(ctx).await?;
    let moves = st::list_all(ctx, APP, "coin_move", None, &[]).await?;
    let (mut total_stock, mut total_value) = (0_i128, 0_i128);
    let mut rows = Vec::new();
    for c in list.as_array().into_iter().flatten() {
        let stock = i128::from(c.get("stock").and_then(Value::as_i64).unwrap_or(0));
        let (cost_total, cost_qty) =
            coin_cost(&moves, c.get("id").and_then(Value::as_str).unwrap_or(""));
        let unit_cost = if cost_qty > 0 {
            div_round(cost_total, cost_qty, Mode::HalfUp)
        } else {
            0
        };
        total_stock += stock;
        total_value += unit_cost * stock;
        let holders = c
            .get("holders")
            .and_then(Value::as_array)
            .map_or(0, Vec::len);
        rows.push(json!({
            "coin": c.get("name"),
            "weight": c.get("weight"),
            "purity": c.get("purity"),
            "count": stock,
            "unit_cost": money(&base, unit_cost),
            "value": money(&base, unit_cost * stock),
            "holders": holders,
        }));
    }
    let col =
        |key: &str, label: &str, kind: &str| json!({ "key": key, "label": label, "kind": kind });
    Ok(json!({
        "columns": [
            col("coin", "Coin", "text"),
            col("weight", "Weight (g)", "qty"),
            col("purity", "Purity", "text"),
            col("count", "Count", "qty"),
            col("unit_cost", "Unit cost", "money"),
            col("value", "Stock value", "money"),
            col("holders", "Holders", "qty"),
        ],
        "rows": rows,
        "totals": { "coin": "", "weight": "", "purity": "", "count": total_stock, "unit_cost": "", "value": money(&base, total_value), "holders": "" },
        "chart": null,
    }))
}

/// `gold.coin.move {side, coin_id, qty, party_id?, price_minor?, account_id?, date?, note?}`: buy,
/// sell, receive for safekeeping, hand back or opening count; `{id, number}`. With `account_id` a
/// buy or sale is paid at once from that cash box or bank.
pub async fn movement(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    if let Some(r) = replay(ctx, "coin_move").await? {
        return Ok(
            json!({ "id": st::id_of(&r)?, "number": st::str_of(&r, "number").unwrap_or("") }),
        );
    }
    let side = in_str(input, "side").unwrap_or("");
    if !matches!(side, "buy" | "sell" | "receive" | "deliver" | "opening") {
        return Err(field_err("side", "validation", "unknown kind"));
    }
    let cid = in_uuid(input, "coin_id")
        .ok_or_else(|| field_err("coin_id", "gold.coin.required", "choose a coin or bar"))?;
    let coin = st::get(ctx, APP, "coin", cid).await?;
    if st::bool_of(&coin, "hidden") && matches!(side, "buy" | "sell") {
        return Err(field_err(
            "coin_id",
            "gold.coin.hidden",
            "this coin is hidden",
        ));
    }
    let unit = st::str_of(&coin, "unit_code").unwrap_or("").to_string();
    let qty = in_int(input, "qty")
        .filter(|q| (1..=1_000_000).contains(q))
        .ok_or_else(|| field_err("qty", "gold.coin.qty", "the count must be above zero"))?;
    let n = i128::from(qty);
    let pid = if side == "opening" {
        None
    } else {
        let p = party(
            ctx,
            in_uuid(input, "party_id"),
            "party_id",
            "gold.coin.party_required",
        )
        .await?;
        Some(st::id_of(&p)?)
    };
    if matches!(side, "sell" | "deliver")
        && count(ctx, "coin_stock", &unit).await? < n
        && !crate::common::negative_stock_allowed(ctx).await?
    {
        return Err(field_err(
            "qty",
            "gold.coin.no_stock",
            "not that many in stock",
        ));
    }
    let date = in_date(ctx, input, "date").await?;
    let books = ensure_books(ctx).await?;
    let base = books.base.as_str();
    let trade = matches!(side, "buy" | "sell");
    let price = if trade {
        in_minor(input, "price_minor")
            .filter(|p| *p > 0)
            .ok_or_else(|| field_err("price_minor", "validation", "the price must be above zero"))?
    } else {
        0
    };
    let total = price * n;
    // An opening count may carry its unit cost; it is kept on the document only (SB-43).
    let open_cost = if side == "opening" {
        in_minor(input, "price_minor")
            .filter(|p| *p > 0)
            .unwrap_or(0)
    } else {
        0
    };
    let stock_in = |l: LineDraft| l.with_base(0);
    let mut lines = match (side, pid) {
        ("buy", Some(p)) => vec![
            stock_in(dr("coin_stock", &unit, n)),
            stock_in(cr("coin_cost", &unit, n)),
            dr("gold_purchases", base, total),
            cr("ap", base, total).party(p),
        ],
        ("sell", Some(p)) => vec![
            stock_in(dr("coin_cost", &unit, n)),
            stock_in(cr("coin_stock", &unit, n)),
            dr("ar", base, total).party(p),
            cr("gold_sales", base, total),
        ],
        ("receive", Some(p)) => vec![
            stock_in(dr("coin_stock", &unit, n)),
            stock_in(cr("coin_party", &unit, n).party(p)),
        ],
        ("deliver", Some(p)) => vec![
            stock_in(dr("coin_party", &unit, n).party(p)),
            stock_in(cr("coin_stock", &unit, n)),
        ],
        _ => vec![
            stock_in(dr("coin_stock", &unit, n)),
            stock_in(cr("gold_opening", &unit, n)),
        ],
    };
    let mut pays: Vec<(Uuid, i128, Option<Value>)> = Vec::new();
    if trade {
        if let Some(Value::Array(rows)) = input.get("payments") {
            for r in rows {
                let a = in_uuid(r, "account_id").ok_or_else(|| {
                    field_err("payments", "validation", "choose the cash box or bank")
                })?;
                let amount = in_minor(r, "amount_minor")
                    .filter(|m| *m > 0)
                    .ok_or_else(|| {
                        field_err("payments", "validation", "the amount must be above zero")
                    })?;
                // a cheque is filed through the money area after the document (SB-48)
                let cheque = (in_str(r, "method") == Some("cheque")).then(|| {
                    json!({
                        "cheque_number": in_str(r, "cheque_number"),
                        "cheque_bank": in_str(r, "cheque_bank"),
                        "cheque_due_date": in_str(r, "cheque_due_date"),
                    })
                });
                if let Some(d) = cheque.as_ref().and_then(|c| in_str(c, "cheque_due_date")) {
                    sarbast_posting::posting::check_date(d)
                        .map_err(|_| field_err("payments", "validation", "bad cheque due date"))?;
                }
                pays.push((a, amount, cheque));
            }
        } else if let Some(a) = in_uuid(input, "account_id") {
            pays.push((a, total, None));
        }
        let paid_sum: i128 = pays.iter().map(|p| p.1).sum();
        if paid_sum > total {
            return Err(field_err(
                "payments",
                "gold.coin.overpaid",
                "payments exceed the total",
            ));
        }
    }
    if let ("sell", Some(p)) = (side, pid) {
        let paid_sum: i128 = pays.iter().map(|p| p.1).sum();
        crate::credit::check(ctx, input, p, 0, total - paid_sum).await?;
    }
    if let Some(p) = pid {
        for (a, amount, cheque) in &pays {
            if cheque.is_some() {
                continue;
            }
            let account = crate::voucher::cash_account(ctx, Some(*a), &books, "payments").await?;
            if side == "sell" {
                lines.push(LineDraft::dr(AccountRef::Id(account), base, *amount));
                lines.push(cr("ar", base, *amount).party(p));
            } else {
                lines.push(dr("ap", base, *amount).party(p));
                lines.push(LineDraft::cr(AccountRef::Id(account), base, *amount));
            }
        }
    }
    let rec = json!({
        "date": date,
        "side": side,
        "coin": cid.to_string(),
        "party": pid.map(|p| p.to_string()),
        "qty": qty,
        "price_minor": st::minor_json(price.max(open_cost)),
        "total_minor": st::minor_json(total.max(open_cost * n)),
        "note": in_str(input, "note"),
        "state": "draft",
    });
    let memo = format!("Coins {side}: {}", st::str_of(&coin, "name").unwrap_or(""));
    let doc = post_doc(
        ctx,
        &COIN_MOVE,
        rec,
        "gold_voucher",
        "journal",
        &date,
        memo.clone(),
        lines,
    )
    .await?;
    if let Some(p) = pid {
        // a cheque leaves the coin entry on account; its receipt (or payment) settles it and
        // files the cheque in the register, so a bounce reopens the debt
        let money_ctx = {
            let mut c = ctx.clone();
            c.idempotency_key = None;
            c
        };
        for (a, amount, cheque) in &pays {
            let Some(cheque) = cheque else { continue };
            let mut pay = json!({
                "kind": if side == "sell" { "receipt" } else { "payment" },
                "party_id": p.to_string(),
                "account_id": a.to_string(),
                "amount_minor": st::minor_json(*amount),
                "date": date,
                "method": "cheque",
                "memo": memo,
            });
            if let (Some(o), Some(c)) = (pay.as_object_mut(), cheque.as_object()) {
                for (k, v) in c.iter().filter(|(_, v)| !v.is_null()) {
                    o.insert(k.clone(), v.clone());
                }
            }
            sarbast_money::payments::save(&money_ctx, &pay).await?;
        }
    }
    Ok(doc)
}

/// `gold.coin.void {id}`: reverse the document's entry (today) and mark it void.
pub async fn void(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which document"))?;
    let rec = st::get(ctx, APP, "coin_move", id).await?;
    if st::str_of(&rec, "state") == Some("void") {
        return Ok(json!({ "ok": true }));
    }
    if let Some(entry) = st::uuid_of(&rec, "journal_entry") {
        let memo = format!(
            "Void coin document {}",
            st::str_of(&rec, "number").unwrap_or("")
        );
        reverse(ctx, entry, &today(ctx).await?, Some(&memo)).await?;
    }
    records::update(
        ctx,
        &COIN_MOVE,
        id,
        st::version_of(&rec),
        st::rec(json!({ "state": "void" })),
    )
    .await
    .map_err(sarbast_posting::errors::map_store)?;
    Ok(json!({ "ok": true }))
}

/// `gold.coin.history`: the latest coin documents.
pub async fn history(ctx: &Ctx) -> Result<Value> {
    let base = base_code(ctx).await?;
    let recs = st::list_all(ctx, APP, "coin_move", None, &["-date", "-number"]).await?;
    let ids: Vec<Uuid> = recs
        .iter()
        .filter_map(|r| st::uuid_of(r, "party"))
        .collect();
    let names = party_names(ctx, &ids).await?;
    let coins: std::collections::HashMap<Uuid, String> = st::list_all(ctx, APP, "coin", None, &[])
        .await?
        .iter()
        .filter_map(|c| Some((st::id_of(c).ok()?, st::str_of(c, "name")?.to_string())))
        .collect();
    let mut out = Vec::new();
    for r in recs
        .iter()
        .filter(|r| st::str_of(r, "state") != Some("draft"))
        .take(100)
    {
        out.push(json!({
            "id": st::id_of(r)?,
            "number": st::str_of(r, "number").unwrap_or(""),
            "date": st::str_of(r, "date").unwrap_or(""),
            "side": st::str_of(r, "side").unwrap_or(""),
            "coin": st::uuid_of(r, "coin").and_then(|c| coins.get(&c)),
            "party": st::uuid_of(r, "party").and_then(|p| names.get(&p)),
            "count": st::int_of(r, "qty").unwrap_or(0),
            "total": money(&base, st::minor_of(r, "total_minor")),
            "void": st::str_of(r, "state") == Some("void"),
        }));
    }
    Ok(Value::Array(out))
}

/// Fine metal (mg) gained or lost through coins in a period: the count that went through the cost
/// accounts, weighed by each coin's weight and purity.
pub async fn profit_fine(ctx: &Ctx, from: &str, to: &str) -> Result<i128> {
    let basis = purity(ctx).await?.bp(24);
    let Some(account) = account_id(ctx, "coin_cost").await? else {
        return Ok(0);
    };
    let mut total = 0;
    for c in st::list_all(ctx, APP, "coin", None, &[]).await? {
        let Some(unit) = unit_id(ctx, st::str_of(&c, "unit_code").unwrap_or("")).await? else {
            continue;
        };
        let mut tx = sarbast_posting::sql::read_tx(ctx).await?;
        let l = sarbast_posting::sql::table(ctx, "ledger", "journal_line")?;
        let e = sarbast_posting::sql::table(ctx, "ledger", "journal_entry")?;
        let row = sqlx::query(sqlx::AssertSqlSafe(format!(
            "select coalesce(sum(l.credit_minor - l.debit_minor), 0)::text as b \
             from {l} l join {e} e on e.id = l.entry \
             where l.account = $1 and l.unit = $2 and e.state in {} \
               and e.\"date\" >= $3::date and e.\"date\" <= $4::date",
            sarbast_posting::sql::COUNTED_STATES
        )))
        .bind(account)
        .bind(unit)
        .bind(from)
        .bind(to)
        .fetch_one(tx.conn())
        .await?;
        tx.commit().await?;
        let n: String = sqlx::Row::try_get(&row, "b")?;
        let each =
            st::minor_of(&c, "weight_mg") * i128::from(st::int_of(&c, "purity_bp").unwrap_or(0));
        total += crate::common::parse_minor(&n)? * each / basis;
    }
    Ok(total)
}
