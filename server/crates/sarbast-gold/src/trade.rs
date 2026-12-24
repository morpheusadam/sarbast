//! Metal accounts of parties: wholesale issue/receive, fixing (turning metal into money), the
//! fixing book, the wholesaler list and the party gold balance.

use std::collections::HashMap;

use rust_decimal::Decimal;
use sarbast_posting::posting::reverse;
use sarbast_posting::tax::line_tax;
use sarbast_posting::{AccountRef, LineDraft, modules, records, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::{
    APP, FIXING, WHOLESALE, XAU, base_code, ensure_books, field_err, grams, in_date, in_int,
    in_minor, in_str, in_uuid, key_balance, metal_value, mg_of, money, party, party_names,
    post_doc, purity, rec_mg, replay, today,
};
use crate::common::{dec_of, rate_unless_exempt};
use crate::stock::unfixed;

fn key(name: &str) -> AccountRef {
    AccountRef::key(name)
}

/// `gold.wholesale.tx`: metal issued to or received from a wholesaler/goldsmith, with the wage.
pub async fn wholesale_tx(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    if let Some(r) = replay(ctx, "wholesale_tx").await? {
        return Ok(
            json!({ "ok": true, "id": st::id_of(&r)?, "number": st::str_of(&r, "number").unwrap_or("") }),
        );
    }
    let pid = st::id_of(
        &party(
            ctx,
            in_uuid(input, "party_id"),
            "party_id",
            "gold.wholesale.party_required",
        )
        .await?,
    )?;
    let direction = match in_str(input, "direction") {
        Some(d @ ("issue" | "receive")) => d,
        _ => return Err(field_err("direction", "validation", "issue or receive")),
    };
    let weight = mg_of(input.get("weight"))
        .filter(|w| *w > 0)
        .ok_or_else(|| {
            field_err(
                "weight",
                "gold.wholesale.weight_positive",
                "the weight must be above zero",
            )
        })?;
    let karat = in_int(input, "karat")
        .filter(|k| (1..=24).contains(k))
        .ok_or_else(|| field_err("karat", "validation", "karat is 1 to 24"))?;
    let wage = in_minor(input, "wage_minor")
        .filter(|w| *w >= 0)
        .ok_or_else(|| field_err("wage_minor", "validation", "bad amount"))?;
    let books = ensure_books(ctx).await?;
    let base = books.base.as_str();
    let fine = purity(ctx).await?.fine(weight, karat);
    let tax = if direction == "issue" {
        line_tax(wage, rate_unless_exempt(ctx, input).await?)
    } else {
        0
    };
    if direction == "issue" {
        crate::credit::check(ctx, input, pid, fine, wage + tax).await?;
    }
    let mut lines = Vec::new();
    if direction == "issue" {
        lines.push(
            LineDraft::dr(key("gold_party"), XAU, fine)
                .with_base(0)
                .party(pid),
        );
        lines.push(LineDraft::cr(key("gold_stock"), XAU, fine).with_base(0));
        if wage > 0 {
            lines.push(LineDraft::dr(key("ar"), base, wage).party(pid));
            lines.push(LineDraft::cr(key("gold_wage"), base, wage));
        }
        if tax > 0 {
            lines.push(LineDraft::dr(key("ar"), base, tax).party(pid));
            lines.push(LineDraft::cr(key("tax_payable"), base, tax));
        }
    } else {
        lines.push(LineDraft::dr(key("gold_stock"), XAU, fine).with_base(0));
        lines.push(
            LineDraft::cr(key("gold_party"), XAU, fine)
                .with_base(0)
                .party(pid),
        );
        if wage > 0 {
            lines.push(LineDraft::dr(key("gold_making_cost"), base, wage));
            lines.push(LineDraft::cr(key("ap"), base, wage).party(pid));
        }
    }
    crate::common::check_stock_out(ctx, "weight", &lines).await?;
    let date = in_date(input, "date")?;
    let rec = json!({
        "date": date,
        "party": pid.to_string(),
        "direction": direction,
        "karat": karat,
        "weight_mg": st::minor_json(weight),
        "fine_mg": st::minor_json(fine),
        "wage_minor": st::minor_json(wage),
        "tax_minor": st::minor_json(tax),
        "note": in_str(input, "note"),
        "state": "draft",
    });
    let memo = format!("Gold {direction} {} g {karat}k", grams(weight));
    let mut res = post_doc(
        ctx,
        &WHOLESALE,
        rec,
        "gold_wholesale",
        "journal",
        &date,
        memo,
        lines,
    )
    .await?;
    if let Some(o) = res.as_object_mut() {
        o.insert("ok".into(), json!(true));
    }
    Ok(res)
}

/// `gold.fixing.create`: fix (settle in money) part of a party's open metal balance at a rate.
pub async fn fixing_create(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    if let Some(r) = replay(ctx, "fixing").await? {
        return Ok(
            json!({ "ok": true, "id": st::id_of(&r)?, "number": st::str_of(&r, "number").unwrap_or("") }),
        );
    }
    // `weight` is the name, `grams_21` the old alias; with `close_all` the weight may be left out
    let close_all = matches!(input.get("close_all"), Some(Value::Bool(true)));
    let weight_in = input
        .get("weight")
        .filter(|v| !v.is_null())
        .or_else(|| input.get("grams_21"));
    let weight_given = match weight_in {
        None | Some(Value::Null) => None,
        Some(_) => Some(mg_of(weight_in).filter(|g| *g > 0).ok_or_else(|| {
            field_err(
                "weight",
                "gold.fixing.grams_positive",
                "the weight must be above zero",
            )
        })?),
    };
    if weight_given.is_none() && !close_all {
        return Err(field_err(
            "weight",
            "gold.fixing.grams_positive",
            "the weight must be above zero",
        ));
    }
    // told in a rate per gram, or in the amount the two sides agreed (the amount drives, F43/F44)
    let amount_given = match input.get("amount_minor") {
        None | Some(Value::Null) => None,
        Some(_) => Some(
            in_minor(input, "amount_minor")
                .filter(|a| *a > 0)
                .ok_or_else(|| {
                    field_err(
                        "amount_minor",
                        "validation",
                        "the amount must be above zero",
                    )
                })?,
        ),
    };
    let rate_given = in_minor(input, "rate_minor").filter(|r| *r > 0);
    if amount_given.is_none() && rate_given.is_none() {
        return Err(field_err(
            "rate_minor",
            "validation",
            "the rate must be above zero",
        ));
    }
    let pid = st::id_of(
        &party(
            ctx,
            in_uuid(input, "party_id"),
            "party_id",
            "gold.fixing.party_required",
        )
        .await?,
    )?;
    let balance = key_balance(ctx, "gold_party", XAU, Some(pid)).await?;
    if balance == 0 {
        return Err(field_err(
            "party_id",
            "gold.fixing.party_required",
            "this party has no open gold",
        ));
    }
    let p = purity(ctx).await?;
    // the purity is typed as a fineness (per mille, 999.9 -> 9999) or a karat; 21k otherwise (SB-36).
    // The entered values are stored and shown back (F32); the fine weight is computed ONCE from them.
    let karat = in_int(input, "karat").filter(|k| (1..=24).contains(k));
    let fineness_bp = match input.get("fineness").filter(|v| !v.is_null()) {
        None => None,
        Some(_) => Some(
            dec_of(input.get("fineness"))
                .filter(|d| *d >= Decimal::ONE && *d <= Decimal::from(1000))
                .and_then(crate::convert::bp_of_per_mille)
                .map(|bp| crate::convert::div_to_basis(bp, p.basis))
                .ok_or_else(|| field_err("fineness", "validation", "fineness is 1 to 1000"))?,
        ),
    };
    let bp = match (fineness_bp, karat) {
        (Some(bp), _) => bp,
        (None, Some(k)) => p.bp(k),
        (None, None) => p.bp(p.ref_karat),
    };
    let open = balance.abs();
    let grams_21 = match weight_given {
        Some(w) => w,
        None => crate::convert::weight_of_fine(open, bp, p.basis),
    };
    // the whole balance: told so, or a weight within 1 mg of it (exact rational check)
    let whole = close_all || crate::convert::is_whole_balance(grams_21, bp, p.basis, open);
    let fine = if whole {
        open
    } else {
        p.fine_at_bp(grams_21, bp)
    };
    if fine > open {
        return Err(field_err(
            "weight",
            "gold.fixing.above_balance",
            "the weight is above the party's open gold",
        ));
    }
    let books = ensure_books(ctx).await?;
    let date = in_date(input, "date")?;
    // the currency the deal is told in: `unit_id` or the code `unit`; absent means the base unit
    let (unit_uuid, unit) = match (in_uuid(input, "unit_id"), in_str(input, "unit")) {
        (Some(u), _) => {
            let rec = st::get(ctx, "ledger", "unit", u).await?;
            (u, st::str_of(&rec, "code").unwrap_or("").to_string())
        }
        (None, Some(code)) => {
            let code = code.to_uppercase();
            let id = crate::common::unit_id(ctx, &code)
                .await?
                .ok_or_else(|| field_err("unit", "validation", "unknown currency"))?;
            (id, code)
        }
        (None, None) => (books.base_id, books.base.clone()),
    };
    let amount = match (amount_given, rate_given) {
        (Some(a), _) => a,
        (None, Some(r)) => metal_value(grams_21, r),
        (None, None) => 0,
    };
    // the rate kept for display is the amount per gram, rounded; the amount stays exact
    let rate = rate_given
        .filter(|_| amount_given.is_none())
        .unwrap_or_else(|| {
            let g = grams_21.max(1);
            sarbast_posting::div_round(amount * 1000, g, sarbast_posting::Mode::HalfUp)
        });
    // a deal in another currency freezes its base value once (typed base_minor, a rate, or the
    // company rate table of the document date) and carries it on both legs
    let (value, doc_rate) = if unit_uuid == books.base_id {
        (amount, None)
    } else {
        let fz = sarbast_money::rates::resolve(
            ctx,
            input,
            unit_uuid,
            &unit,
            Some(books.base_id),
            amount,
        )
        .await?;
        (fz.base_minor, fz.doc_rate(&unit))
    };
    let u = unit.as_str();
    let party_owes = balance > 0;
    let lines = if party_owes {
        vec![
            LineDraft::dr(key("ar"), u, amount)
                .with_base(value)
                .party(pid),
            LineDraft::cr(key("gold_sales"), u, amount).with_base(value),
            LineDraft::dr(key("gold_cost_of_sales"), XAU, fine).with_base(0),
            LineDraft::cr(key("gold_party"), XAU, fine)
                .with_base(0)
                .party(pid),
        ]
    } else {
        vec![
            LineDraft::dr(key("gold_purchases"), u, amount).with_base(value),
            LineDraft::cr(key("ap"), u, amount)
                .with_base(value)
                .party(pid),
            LineDraft::dr(key("gold_party"), XAU, fine)
                .with_base(0)
                .party(pid),
            LineDraft::cr(key("gold_cost_of_sales"), XAU, fine).with_base(0),
        ]
    };
    // the exact rate per gram (F48): typed, else the amount over the weight to 6 places
    let exact = match in_str(input, "rate").filter(|r| sarbast_posting::posting::valid_rate(r)) {
        Some(r) => r.to_string(),
        None => {
            let q = amount * 1_000_000_000 / grams_21.max(1);
            format!("{}.{:06}", q / 1_000_000, q % 1_000_000)
        }
    };
    let rec = json!({
        "date": date,
        "party": pid.to_string(),
        "direction": if party_owes { "party_owes" } else { "we_owe" },
        "rate": exact,
        "grams_21_mg": st::minor_json(p.as_ref_karat(fine)),
        "weight_mg": st::minor_json(grams_21),
        "purity_bp": st::minor_json(bp),
        "karat": st::minor_json(i128::from(karat.unwrap_or(if fineness_bp.is_some() { 0 } else { p.ref_karat }))),
        "fine_mg": st::minor_json(fine),
        "close_all": whole,
        "rate_minor": st::minor_json(rate),
        "amount_minor": st::minor_json(amount),
        "unit": unit_uuid.to_string(),
        "base_minor": st::minor_json(value),
        "state": "draft",
    });
    let memo = format!("Gold fixing {} g {}k", grams(grams_21), karat.unwrap_or(21));
    let mut res = crate::common::post_doc_rated(
        ctx,
        &FIXING,
        rec,
        "gold_fixing",
        "journal",
        &date,
        memo,
        lines,
        doc_rate,
    )
    .await?;
    if let Some(o) = res.as_object_mut() {
        o.insert("ok".into(), json!(true));
        // what was stored, so the screen shows the deal as the books hold it (F43/F44)
        o.insert("amount_minor".into(), st::minor_json(amount));
        o.insert("base_minor".into(), st::minor_json(value));
        o.insert("unit".into(), json!(unit));
    }
    Ok(res)
}

/// `gold.fixing.void {id, reason?}`: reverse the fixing's entry (dated today, so a closed day is
/// never edited) and mark it void. The party's open metal comes back. Voiding twice is a no-op.
pub async fn fixing_void(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let id = in_uuid(input, "id").ok_or_else(|| field_err("id", "required", "which fixing"))?;
    let rec = st::get(ctx, APP, "fixing", id).await?;
    if st::str_of(&rec, "state") == Some("void") {
        return Ok(json!({ "ok": true }));
    }
    if let Some(entry) = st::uuid_of(&rec, "journal_entry") {
        let mut memo = format!(
            "Void gold fixing {}",
            st::str_of(&rec, "number").unwrap_or("")
        );
        if let Some(reason) = input
            .get("reason")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            memo = format!("{memo}: {reason}");
        }
        reverse(ctx, entry, &today(), Some(&memo)).await?;
    }
    records::update(
        ctx,
        &FIXING,
        id,
        st::version_of(&rec),
        st::rec(json!({ "state": "void" })),
    )
    .await
    .map_err(sarbast_posting::errors::map_store)?;
    Ok(json!({ "ok": true }))
}

/// Parts of ten thousand as per mille text (`9995` -> `999.5`).
fn per_mille(bp: i128) -> String {
    Decimal::try_from_i128_with_scale(bp, 1)
        .map(|d| d.normalize().to_string())
        .unwrap_or_default()
}

/// `gold.fixing.book`: open metal balances, the fixings and the consignments.
pub async fn fixing_book(ctx: &Ctx) -> Result<Value> {
    let unit = base_code(ctx).await?;
    let p = purity(ctx).await?;
    let open = unfixed(ctx).await?;
    let fixings = st::list_all(
        ctx,
        APP,
        "fixing",
        Some(json!({ "state": "posted" })),
        &["-date"],
    )
    .await?;
    let cons = st::list_all(ctx, APP, "consignment", None, &["-date"]).await?;
    let mut ids: Vec<Uuid> = open.iter().map(|u| u.0).collect();
    ids.extend(
        fixings
            .iter()
            .chain(cons.iter())
            .filter_map(|r| st::uuid_of(r, "party")),
    );
    ids.sort();
    ids.dedup();
    let names = party_names(ctx, &ids).await?;
    let name = |id: Option<Uuid>| id.and_then(|i| names.get(&i).cloned()).unwrap_or_default();
    // a fixing told in another currency shows its own unit; older rows are in the base unit
    let mut codes: HashMap<Uuid, String> = HashMap::new();
    for u in fixings.iter().filter_map(|f| st::uuid_of(f, "unit")) {
        if let std::collections::hash_map::Entry::Vacant(e) = codes.entry(u) {
            let rec = st::get(ctx, "ledger", "unit", u).await?;
            e.insert(st::str_of(&rec, "code").unwrap_or("").to_string());
        }
    }
    let code_of = |f: &sotun_store::Record| {
        st::uuid_of(f, "unit")
            .and_then(|u| codes.get(&u).cloned())
            .unwrap_or_else(|| unit.clone())
    };
    Ok(json!({
        "unfixed": open.iter().map(|(id, fine, since)| json!({
            "party_id": id,
            "party_name": name(Some(*id)),
            "grams_21": grams(p.as_ref_karat(*fine)),
            "fine": grams(*fine),
            "since": since,
        })).collect::<Vec<_>>(),
        "fixings": fixings.iter().map(|f| json!({
            "id": st::id_of(f).map(|i| i.to_string()).unwrap_or_default(),
            "date": st::str_of(f, "date").unwrap_or(""),
            "party_name": name(st::uuid_of(f, "party")),
            "grams_21": grams(st::minor_of(f, "grams_21_mg")),
            "number": st::str_of(f, "number").unwrap_or(""),
            "weight": (st::minor_of(f, "weight_mg") > 0).then(|| grams(st::minor_of(f, "weight_mg"))),
            "karat": st::int_of(f, "karat").filter(|k| *k > 0),
            "fineness": (st::minor_of(f, "purity_bp") > 0).then(|| per_mille(st::minor_of(f, "purity_bp"))),
            "rate": money(&code_of(f), st::minor_of(f, "rate_minor")),
            "amount": money(&code_of(f), st::minor_of(f, "amount_minor")),
        })).collect::<Vec<_>>(),
        "consignments": cons.iter().map(|c| json!({
            "id": st::id_of(c).map(|i| i.to_string()).unwrap_or_default(),
            "date": st::str_of(c, "date").unwrap_or(""),
            "party_name": name(st::uuid_of(c, "party")),
            "direction": st::str_of(c, "direction").unwrap_or(""),
            "pieces": st::int_of(c, "pieces").unwrap_or(0),
            "weight": grams(rec_mg(c, "weight")),
            "status": st::str_of(c, "status").unwrap_or("open"),
        })).collect::<Vec<_>>(),
    }))
}

/// `gold.wholesale.list`: parties with wholesale movements, their 21k balance and money balance.
pub async fn wholesale_list(ctx: &Ctx) -> Result<Value> {
    let unit = base_code(ctx).await?;
    let p = purity(ctx).await?;
    let txs = st::list_all(
        ctx,
        APP,
        "wholesale_tx",
        Some(json!({ "state": "posted" })),
        &[],
    )
    .await?;
    let mut last: HashMap<Uuid, String> = HashMap::new();
    for t in &txs {
        if let Some(id) = st::uuid_of(t, "party") {
            let d = st::str_of(t, "date").unwrap_or("").to_string();
            let e = last.entry(id).or_default();
            if d > *e {
                *e = d;
            }
        }
    }
    let ids: Vec<Uuid> = last.keys().copied().collect();
    let names = party_names(ctx, &ids).await?;
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        let fine = key_balance(ctx, "gold_party", XAU, Some(id)).await?;
        let cash = key_balance(ctx, "ar", &unit, Some(id)).await?
            + key_balance(ctx, "ap", &unit, Some(id)).await?;
        out.push(json!({
            "id": id,
            "name": names.get(&id).cloned().unwrap_or_default(),
            "city": "",
            "gold_21": grams(p.as_ref_karat(fine)),
            "cash": money(&unit, cash),
            "last_tx": last.get(&id).cloned().unwrap_or_default(),
        }));
    }
    out.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    Ok(Value::Array(out))
}

/// `gold.party.balance`: the party's open metal balance told in 21k grams (positive = they owe).
/// `sb_gold.party.balances`: every party with an open 21k balance, for the contacts list column.
pub async fn party_balances_all(ctx: &Ctx) -> Result<Value> {
    let p = purity(ctx).await?;
    let (Some(acc), Some(unit)) = (
        crate::common::account_id(ctx, "gold_party").await?,
        crate::common::unit_id(ctx, XAU).await?,
    ) else {
        return Ok(json!([]));
    };
    let rows: Vec<Value> = crate::common::party_balances(ctx, acc, unit)
        .await?
        .into_iter()
        .filter(|(_, b, _, _)| *b != 0)
        .map(|(id, b, _, _)| json!({ "party_id": id, "karat": p.ref_karat, "weight": grams(p.as_ref_karat(b)) }))
        .collect();
    Ok(json!(rows))
}

pub async fn party_balance(ctx: &Ctx, input: &Value) -> Result<Value> {
    let pid = st::id_of(&party(ctx, in_uuid(input, "party_id"), "party_id", "required").await?)?;
    let fine = key_balance(ctx, "gold_party", XAU, Some(pid)).await?;
    let p = purity(ctx).await?;
    Ok(json!([{ "karat": p.ref_karat, "weight": grams(p.as_ref_karat(fine)) }]))
}

/// `sb_gold.party.statement {party_id}`: every counted gold movement of one party in date order
/// (openings included), in 21k grams with a running balance (positive = they owe us). Exam row 28.
pub async fn party_statement(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    let pid = in_uuid(input, "party_id")
        .ok_or_else(|| field_err("party_id", "validation", "choose a party"))?;
    let p = purity(ctx).await?;
    let (Some(acc), Some(unit)) = (
        crate::common::account_id(ctx, "gold_party").await?,
        crate::common::unit_id(ctx, XAU).await?,
    ) else {
        return Ok(json!({ "lines": [], "balance": grams(0) }));
    };
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let q = format!(
        "select e.date::text, coalesce(e.number, ''), coalesce(nullif(e.source_kind, ''), e.purpose, ''), e.id::text, \
                sum(l.debit_minor - l.credit_minor)::text \
         from {l} l join {e} e on e.id = l.entry \
         where l.account = $1 and l.unit = $2 and l.party = $3 and l.archived_at is null \
           and e.archived_at is null and e.state in {} \
         group by e.id, e.date, e.number, e.source_kind, e.purpose, e.created_at \
         order by e.date, e.created_at, e.id",
        sql::COUNTED_STATES
    );
    let mut tx = sql::read_tx(ctx).await?;
    let rows: Vec<(String, String, String, String, String)> =
        sqlx::query_as(sqlx::AssertSqlSafe(q))
            .bind(acc)
            .bind(unit)
            .bind(pid)
            .fetch_all(tx.conn())
            .await?;
    tx.commit().await?;
    let mut run = 0i128;
    let lines: Vec<Value> = rows
        .into_iter()
        .map(|(date, number, kind, id, net)| {
            let net = net.parse::<i128>().unwrap_or(0);
            run += net;
            json!({
                "date": date,
                "number": number,
                "kind": kind,
                "doc_id": id,
                "weight": grams(p.as_ref_karat(net)),
                "balance": grams(p.as_ref_karat(run)),
            })
        })
        .collect();
    Ok(json!({ "lines": lines, "balance": grams(p.as_ref_karat(run)) }))
}
