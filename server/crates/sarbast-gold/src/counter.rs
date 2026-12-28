//! The counter sale: tagged pieces sold for cash, card, transfer, old gold or on account.

use sarbast_posting::tax::line_tax_checked;
use sarbast_posting::{AccountRef, Code, LineDraft, modules, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::rate_unless_exempt;
use crate::common::{
    APP, Metal, SALE, XAU, ensure_books, field_err, fine_per_mille, grams, in_date, in_int,
    in_minor, in_str, in_uuid, is_code, metal_value, mg_of, party, post_doc, purity, rec_mg,
    replay,
};
use crate::voucher::cash_box;

/// One priced line of the sale.
struct Line {
    tag: Option<(Uuid, i64)>,
    weight_mg: i128,
    karat: i64,
    /// Silver and platinum lines carry their fineness (per mille) and fine weight instead of a karat.
    metal: Metal,
    fineness: Option<(String, i128)>,
    rate: i128,
    wage: i128,
    stone: i128,
    /// The seller's profit on the piece, charged above the metal and the wage.
    profit: i128,
    discount: i128,
}

impl Line {
    fn metal(&self) -> i128 {
        metal_value(self.weight_mg, self.rate)
    }
    fn total(&self) -> i128 {
        self.metal() + self.wage + self.stone + self.profit - self.discount
    }
}

fn key(name: &str) -> AccountRef {
    AccountRef::key(name)
}

/// The shop's default money account of one kind in the base currency: the first cash box
/// (`cash`) or bank / card reader (`bank`); the system account only when none is set up.
async fn default_money_account(
    ctx: &Ctx,
    books: &crate::common::Books,
    is_cash: bool,
) -> Result<AccountRef> {
    let kind = if is_cash { "cash" } else { "bank" };
    let mut boxes = st::list_all(
        ctx,
        "money",
        "cash_account",
        Some(json!({ "kind": kind })),
        &["code"],
    )
    .await?;
    boxes.retain(|r| st::uuid_of(r, "unit").is_none_or(|u| u == books.base_id));
    Ok(boxes
        .iter()
        .find_map(|r| st::uuid_of(r, "account"))
        .map_or_else(|| key(kind), AccountRef::Id))
}

/// `gold.counter.complete`: post the sale and mark its tags sold.
pub async fn complete(ctx: &Ctx, input: &Value) -> Result<Value> {
    modules::require(ctx, "gold").await?;
    if let Some(r) = replay(ctx, "sale").await? {
        return Ok(
            json!({ "id": st::id_of(&r)?, "number": st::str_of(&r, "number").unwrap_or("") }),
        );
    }
    let raw = input
        .get("lines")
        .and_then(Value::as_array)
        .filter(|a| !a.is_empty())
        .ok_or_else(|| field_err("lines", "gold.counter.no_lines", "add at least one piece"))?;
    let mut lines = Vec::with_capacity(raw.len());
    for (i, l) in raw.iter().enumerate() {
        let path = |f: &str| format!("lines.{i}.{f}");
        let metal = Metal::read(l, &path("metal"))?;
        let tag = match in_uuid(l, "tag_id") {
            Some(id) => {
                let t = match st::get(ctx, APP, "tag", id).await {
                    Ok(t) => t,
                    Err(e) if is_code(&e, Code::NotFound) => {
                        return Err(field_err(
                            &path("tag_id"),
                            "gold.counter.tag_unavailable",
                            "no such tag",
                        ));
                    }
                    Err(e) => return Err(e),
                };
                if !matches!(st::str_of(&t, "status"), Some("in_stock" | "consigned_in")) {
                    return Err(field_err(
                        &path("tag_id"),
                        "gold.counter.tag_unavailable",
                        "this piece is not in stock",
                    ));
                }
                if metal != Metal::Gold {
                    return Err(field_err(
                        &path("metal"),
                        "validation",
                        "a tagged piece is gold; silver and platinum are sold without a tag",
                    ));
                }
                Some(t)
            }
            None => None,
        };
        let weight_mg = match l.get("weight") {
            None | Some(Value::Null) => tag.as_ref().map(|t| rec_mg(t, "weight")),
            v => mg_of(v),
        }
        .filter(|w| *w > 0)
        .ok_or_else(|| {
            field_err(
                &path("weight"),
                "validation",
                "the weight must be above zero",
            )
        })?;
        let (karat, fineness) = if metal == Metal::Gold {
            let k = in_int(l, "karat")
                .or_else(|| tag.as_ref().and_then(|t| st::int_of(t, "karat")))
                .filter(|k| (1..=24).contains(k))
                .ok_or_else(|| field_err(&path("karat"), "validation", "karat is 1 to 24"))?;
            (k, None)
        } else {
            metal.ensure_unit(ctx).await?;
            (0, Some(fine_per_mille(l, &path("fineness"), weight_mg)?))
        };
        let amount = |f: &str| {
            in_minor(l, f)
                .filter(|v| *v >= 0)
                .ok_or_else(|| field_err(&path(f), "validation", "bad amount"))
        };
        let line = Line {
            tag: match &tag {
                Some(t) => Some((st::id_of(t)?, st::version_of(t))),
                None => None,
            },
            weight_mg,
            karat,
            metal,
            fineness,
            rate: amount("rate_minor")?,
            wage: amount("wage_minor")?,
            stone: amount("stone_minor")?,
            profit: amount("profit_minor")?,
            discount: amount("discount_minor")?,
        };
        if line.total() < 0 {
            return Err(field_err(
                &path("discount_minor"),
                "validation",
                "the discount is above the price",
            ));
        }
        lines.push(line);
    }
    let mut seen = std::collections::HashSet::new();
    for (i, l) in lines.iter().enumerate() {
        if let Some((id, _)) = l.tag
            && !seen.insert(id)
        {
            return Err(field_err(
                &format!("lines.{i}.tag_id"),
                "gold.counter.tag_unavailable",
                "the same piece twice",
            ));
        }
    }

    let empty = Vec::new();
    let trade_ins = input
        .get("trade_ins")
        .and_then(Value::as_array)
        .unwrap_or(&empty);
    let mut ins = Vec::with_capacity(trade_ins.len());
    for (i, t) in trade_ins.iter().enumerate() {
        let path = |f: &str| format!("trade_ins.{i}.{f}");
        let w = mg_of(t.get("weight")).filter(|w| *w > 0).ok_or_else(|| {
            field_err(
                &path("weight"),
                "validation",
                "the weight must be above zero",
            )
        })?;
        let k = in_int(t, "karat")
            .filter(|k| (1..=24).contains(k))
            .ok_or_else(|| field_err(&path("karat"), "validation", "karat is 1 to 24"))?;
        let v = in_minor(t, "value_minor")
            .filter(|v| *v >= 0)
            .ok_or_else(|| field_err(&path("value_minor"), "validation", "bad amount"))?;
        ins.push((w, k, v));
    }

    // the sale day: the shop's own day sent by the client (back-dating allowed, exam row 65),
    // else the UTC day; a day after tomorrow is a typo
    let date = in_date(ctx, input, "date").await?;
    let latest = time::OffsetDateTime::now_utc()
        .date()
        .next_day()
        .map(|d| d.to_string())
        .unwrap_or_default();
    if date > latest {
        return Err(field_err("date", "validation", "the date is in the future"));
    }
    let books = ensure_books(ctx).await?;
    // each payment lands on a real money account: the one chosen, else the shop's first cash box
    // (cash) or bank / card reader (card, transfer) in the base currency
    let mut paid: Vec<(AccountRef, bool, i128)> = Vec::new();
    // a box in another currency takes its own amount; it is valued in base at today's rate and
    // crosses through the exchange clearing account (never used for change)
    let mut fx_lines: Vec<LineDraft> = Vec::new();
    let empty_p = Vec::new();
    let pays = input
        .get("payments")
        .and_then(Value::as_array)
        .unwrap_or(&empty_p);
    for (i, p) in pays.iter().enumerate() {
        let path = |f: &str| format!("payments.{i}.{f}");
        let a = in_minor(p, "amount_minor")
            .filter(|v| *v >= 0)
            .ok_or_else(|| field_err(&path("amount_minor"), "validation", "bad amount"))?;
        let is_cash = match in_str(p, "method") {
            Some("cash") => true,
            Some("card" | "transfer") => false,
            _ => {
                return Err(field_err(
                    &path("method"),
                    "validation",
                    "cash, card or transfer",
                ));
            }
        };
        let acc = match in_uuid(p, "account_id") {
            Some(id) => {
                let (account, unit) = cash_box(ctx, Some(id), &path("account_id")).await?;
                match unit.filter(|u| *u != books.base_id) {
                    None => AccountRef::Id(account),
                    Some(_) if a == 0 => continue,
                    Some(u) => {
                        let rec = st::get(ctx, "ledger", "unit", u).await?;
                        let code = st::str_of(&rec, "code").unwrap_or("").to_string();
                        let value = sarbast_money::common::base_amount(
                            ctx,
                            &json!({ "date": date }),
                            u,
                            &code,
                            Some(books.base_id),
                            a,
                        )
                        .await?;
                        let clearing =
                            AccountRef::Id(sarbast_money::exchange::fx_clearing(ctx).await?);
                        fx_lines.extend([
                            LineDraft::dr(AccountRef::Id(account), &code, a).with_base(value),
                            LineDraft::cr(clearing.clone(), &code, a).with_base(value),
                        ]);
                        paid.push((clearing, false, value));
                        continue;
                    }
                }
            }
            None => default_money_account(ctx, &books, is_cash).await?,
        };
        paid.push((acc, is_cash, a));
    }
    let cash: i128 = paid.iter().filter(|p| p.1).map(|p| p.2).sum();
    let bank: i128 = paid.iter().filter(|p| !p.1).map(|p| p.2).sum();

    let party_id = in_uuid(input, "party_id");
    if party_id.is_some() {
        party(ctx, party_id, "party_id", "validation").await?;
    }
    let total: i128 = lines.iter().map(Line::total).sum();
    let metal: i128 = lines.iter().map(Line::metal).sum();
    let tradein: i128 = ins.iter().map(|t| t.2).sum();
    // VAT is on what is charged above the metal (wage, stones, less discount), never on the metal
    let rate = rate_unless_exempt(ctx, input).await?;
    let mut tax: i128 = 0;
    for l in &lines {
        tax += line_tax_checked((l.total() - l.metal()).max(0), rate)?;
    }
    // the invoice discount comes off the whole bill after VAT
    let inv_disc = in_minor(input, "discount_minor")
        .filter(|v| *v >= 0)
        .ok_or_else(|| field_err("discount_minor", "validation", "bad amount"))?;
    if inv_disc > total + tax {
        return Err(field_err(
            "discount_minor",
            "validation",
            "the discount is above the total",
        ));
    }
    let profit: i128 = lines.iter().map(|l| l.profit).sum();
    let rest = total + tax - inv_disc - tradein - cash - bank;
    let mut on_account = 0;
    let mut change = 0;
    if rest > 0 {
        if party_id.is_none() {
            return Err(field_err(
                "payments",
                "gold.counter.underpaid",
                "the payments do not cover the total; choose a customer to sell on account",
            ));
        }
        on_account = rest;
    } else if rest < 0 {
        // with a customer chosen the excess goes to their account (pays old debt or stays as credit)
        // unless the cashier hands it back; without one it is change out of the cash taken
        let hand_back = party_id.is_none() || in_str(input, "excess") == Some("change");
        if !hand_back {
            on_account = rest;
        } else if cash + rest < 0 {
            return Err(field_err(
                "payments",
                "gold.counter.overpaid",
                "the payments are above the total",
            ));
        } else {
            change = -rest;
        }
    }

    let p = purity(ctx).await?;
    let base = books.base.as_str();
    let mut out: Vec<LineDraft> = fx_lines;
    let mut push = |l: LineDraft, amount: i128| {
        if amount != 0 {
            out.push(l);
        }
    };
    for (acc, _, a) in &paid {
        push(LineDraft::dr(acc.clone(), base, *a), *a);
    }
    if change > 0 {
        // change is handed back from the first cash box that took cash
        let till = paid.iter().find(|p| p.1 && p.2 > 0).map(|p| p.0.clone());
        if let Some(till) = till {
            push(LineDraft::cr(till, base, change), change);
        }
    }
    if let Some(pid) = party_id {
        if on_account > 0 {
            push(
                LineDraft::dr(key("ar"), base, on_account).party(pid),
                on_account,
            );
        } else {
            push(
                LineDraft::cr(key("ar"), base, -on_account).party(pid),
                on_account,
            );
        }
    }
    push(LineDraft::dr(key("gold_purchases"), base, tradein), tradein);
    push(LineDraft::cr(key("gold_sales"), base, metal), metal);
    push(LineDraft::cr(key("gold_profit"), base, profit), profit);
    push(
        LineDraft::dr(key("gold_sales_discount"), base, inv_disc),
        inv_disc,
    );
    let wage = total - metal - profit;
    if wage > 0 {
        push(LineDraft::cr(key("gold_wage"), base, wage), wage);
    } else {
        push(LineDraft::dr(key("gold_wage"), base, -wage), wage);
    }
    push(LineDraft::cr(key("tax_payable"), base, tax), tax);
    // gold goes out in 24k fine milligrams; silver and platinum go out in their own units
    let gold_out: i128 = lines
        .iter()
        .filter(|l| l.metal == Metal::Gold)
        .map(|l| p.fine(l.weight_mg, l.karat))
        .sum();
    let fine_in: i128 = ins.iter().map(|t| p.fine(t.0, t.1)).sum();
    let mut other_out: Vec<(Metal, i128)> = Vec::new();
    for l in lines.iter().filter(|l| l.metal != Metal::Gold) {
        let fine = l.fineness.as_ref().map_or(0, |f| f.1);
        match other_out.iter_mut().find(|o| o.0 == l.metal) {
            Some(o) => o.1 += fine,
            None => other_out.push((l.metal, fine)),
        }
    }
    let fine_out = gold_out;
    push(
        LineDraft::dr(key("gold_cost_of_sales"), XAU, fine_out).with_base(0),
        fine_out,
    );
    push(
        LineDraft::cr(key("gold_stock"), XAU, fine_out).with_base(0),
        fine_out,
    );
    for (m, fine) in &other_out {
        push(
            LineDraft::dr(key("gold_cost_of_sales"), m.unit(), *fine).with_base(0),
            *fine,
        );
        push(
            LineDraft::cr(key("gold_stock"), m.unit(), *fine).with_base(0),
            *fine,
        );
    }
    push(
        LineDraft::dr(key("gold_stock"), XAU, fine_in).with_base(0),
        fine_in,
    );
    push(
        LineDraft::cr(key("gold_cost_of_sales"), XAU, fine_in).with_base(0),
        fine_in,
    );

    crate::common::check_stock_out(ctx, "lines", &out).await?;
    let weight: i128 = lines.iter().map(|l| l.weight_mg).sum();
    let snapshot: Vec<Value> = lines
        .iter()
        .map(|l| {
            json!({
                "tag_id": l.tag.map(|t| t.0.to_string()),
                "weight": grams(l.weight_mg),
                "karat": l.karat,
                "metal": l.metal.name(),
                "fineness": l.fineness.as_ref().map(|f| f.0.clone()),
                "rate_minor": l.rate.to_string(),
                "wage_minor": l.wage.to_string(),
                "stone_minor": l.stone.to_string(),
                "profit_minor": l.profit.to_string(),
                "discount_minor": l.discount.to_string(),
            })
        })
        .collect();
    let rec = json!({
        "date": date,
        "party": party_id.map(|p| p.to_string()),
        "total_minor": st::minor_json(total + tax - inv_disc),
        "tax_minor": st::minor_json(tax),
        "metal_minor": st::minor_json(metal),
        "tradein_minor": st::minor_json(tradein),
        "paid_minor": st::minor_json(cash + bank - change),
        "weight_mg": st::minor_json(weight),
        "lines": { "lines": snapshot, "discount_minor": inv_disc.to_string(), "trade_ins": ins.iter().map(|t| json!({ "weight": grams(t.0), "karat": t.1, "value_minor": t.2.to_string() })).collect::<Vec<_>>() },
        "state": "draft",
    });
    let res = post_doc(
        ctx,
        &SALE,
        rec,
        "gold_sale",
        "sale",
        &date,
        "Gold counter sale".into(),
        out,
    )
    .await?;
    for l in &lines {
        if let Some((id, version)) = l.tag {
            st::update(
                ctx,
                APP,
                "tag",
                id,
                version,
                &st::rec(json!({ "status": "sold", "exit_date": date })),
                &[],
            )
            .await?;
        }
    }
    Ok(res)
}
