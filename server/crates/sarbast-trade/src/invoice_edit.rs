//! Changing a saved invoice, and settling one while it is saved.
//!
//! Nothing posted is ever rewritten: an edit saves a new version under the same number, takes the
//! old one back (its entry reversed, its goods returned) and moves the payments over. Both stay in
//! the books, linked by `replaces` and `replaced_by`. All of it runs inside the save's own unit.

use rust_decimal::Decimal;
use sarbast_money::payments;
use sarbast_party::util::dec_of;
use sarbast_posting::records::{self, INVOICE, PAYMENT};
use sarbast_posting::{Code, st};
use sarbast_stock::item::on_hand_in;
use sarbast_stock::moves;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::{FieldError, Result};
use uuid::Uuid;

use crate::invoice::{
    APP, Draft, SOURCE, WALK_IN, field_err, in_str, is_code, returns_of, void_in_unit,
};

/// More ways to pay one invoice at once than any till needs.
const MAX_PAYMENTS: usize = 20;

/// The older version an edit replaces.
pub(crate) struct Edit {
    pub(crate) id: Uuid,
    pub(crate) edits: i64,
    kind: String,
    number: String,
    date: String,
    /// Posted payments of the old version, moved to the new one at the end.
    paid: Vec<Record>,
    /// The goods the old version brought in: item, warehouse, how many, and what was there.
    came_in: Vec<(Uuid, Uuid, Decimal, Decimal)>,
    /// The old version was owed in a foreign currency of this unit.
    owed: Option<Uuid>,
}

/// Check that `old` may be changed into `d`.
pub(crate) async fn start(ctx: &Ctx, old: Uuid, d: &Draft) -> Result<Edit> {
    let no = |issue: &str, why: &str| Err(field_err(Code::Validation, "replaces", issue, why));
    // two edits, or an edit and a receipt, of one invoice take turns
    crate::invoice::hold(ctx, old).await?;
    let inv = match st::get(ctx, APP, "invoice", old).await {
        Ok(r) => r,
        Err(e) if is_code(&e, Code::NotFound) => {
            return no("invoice.not_found", "no such invoice");
        }
        Err(e) => return Err(e),
    };
    let state = st::str_of(&inv, "state").unwrap_or("");
    if !matches!(state, "draft" | "posted") {
        return no(
            "invoice.edit.state",
            "only a draft or a posted invoice can be changed",
        );
    }
    let kind = st::str_of(&inv, "kind").unwrap_or("").to_string();
    let turned = kind != d.kind;
    if turned {
        let plain = |k: &str| matches!(k, "sale" | "purchase");
        if !plain(&kind)
            || !plain(&d.kind)
            || !sarbast_posting::shop_roles::shop_edition(ctx).await?
        {
            return no(
                "invoice.edit.kind",
                "an edit cannot turn a sale into a purchase",
            );
        }
    }
    if state == "posted" && !d.post {
        return no(
            "invoice.edit.to_draft",
            "a posted invoice stays posted when it is changed",
        );
    }
    if !returns_of(ctx, old).await?.is_empty() {
        return no(
            "invoice.edit.returned",
            "goods of this invoice were returned; void the return first",
        );
    }
    let of_old = json!({ "invoice": old.to_string() });
    if !crate::einvoice::submissions(ctx, Some(of_old.clone()))
        .await?
        .is_empty()
    {
        return no(
            "invoice.edit.sent",
            "this invoice was sent to the tax portal; correct it there",
        );
    }
    let plans = st::list_all(ctx, "money", "instalment_plan", Some(of_old.clone()), &[]).await?;
    if plans
        .iter()
        .any(|p| st::str_of(p, "state") == Some("active"))
    {
        return no(
            "invoice.edit.plan",
            "this invoice is paid in instalments; void the plan first",
        );
    }
    let mut posted = of_old;
    posted["state"] = json!("posted");
    let paid = records::list(ctx, &PAYMENT, Some(posted), &["date"]).await?;
    // a receipt cannot settle a purchase, nor a payment a sale
    if turned && (!paid.is_empty() || st::minor_of(&inv, "paid_minor") > 0) {
        return Err(field_err(
            Code::Validation,
            "kind",
            "invoice.edit.kind_paid",
            "this invoice has payments, so it stays a sale or a purchase",
        ));
    }
    if !paid.is_empty() {
        if st::uuid_of(&inv, "party") != Some(d.party) {
            return Err(field_err(
                Code::Validation,
                "party_id",
                "invoice.edit.party_paid",
                "this invoice has payments, so its contact cannot change",
            ));
        }
        let owed = d.doc.as_ref().filter(|c| c.owed.is_some()).map(|c| c.unit);
        if st::uuid_of(&inv, "owed_unit") != owed {
            return Err(field_err(
                Code::Validation,
                "doc_unit",
                "invoice.edit.currency_paid",
                "this invoice has payments, so its currency cannot change",
            ));
        }
        // the money received left the debt at the old rate
        let rate = |r: &str| r.parse::<Decimal>().unwrap_or_default();
        if let Some(c) = d.doc.as_ref().filter(|c| c.owed.is_some())
            && rate(c.rate_text()) != rate(st::str_of(&inv, "rate").unwrap_or(""))
        {
            return Err(field_err(
                Code::Validation,
                "rate",
                "invoice.edit.rate_paid",
                "this invoice has payments, so its rate cannot change",
            ));
        }
    }
    let was = moves::moves_of(ctx, SOURCE, old).await?;
    let mut items: Vec<Uuid> = was.iter().filter_map(|m| st::uuid_of(m, "item")).collect();
    items.extend(d.items());
    moves::lock(ctx, &items).await?;
    let mut came_in: Vec<(Uuid, Uuid, Decimal, Decimal)> = Vec::new();
    for m in was
        .iter()
        .filter(|m| st::str_of(m, "direction") == Some("in"))
    {
        let (Some(item), Some(place)) = (st::uuid_of(m, "item"), st::uuid_of(m, "warehouse"))
        else {
            continue;
        };
        match came_in.iter_mut().find(|c| (c.0, c.1) == (item, place)) {
            Some(c) => c.2 += dec_of(m, "qty"),
            None => {
                let have = on_hand_in(ctx, item, place).await?;
                came_in.push((item, place, dec_of(m, "qty"), have));
            }
        }
    }
    Ok(Edit {
        id: old,
        edits: inv.get("edits").and_then(Value::as_i64).unwrap_or(0),
        kind,
        number: st::str_of(&inv, "number").unwrap_or("").to_string(),
        date: sarbast_party::util::date_part(&inv, "date"),
        paid,
        came_in,
        owed: st::uuid_of(&inv, "owed_unit"),
    })
}

impl Edit {
    /// The number of the old version, unless the user typed another one or the kind changed: sales
    /// and purchases count apart.
    pub(crate) fn keeps_number(&self, d: &Draft) -> Option<String> {
        if self.kind != d.kind {
            return None;
        }
        d.manual_number
            .as_ref()
            .is_none_or(|n| *n == self.number)
            .then(|| self.number.clone())
    }

    /// Take the old version back, on its own date.
    pub(crate) async fn release(&self, ctx: &Ctx) -> Result<()> {
        let input = json!({
            "id": self.id.to_string(),
            "date": self.date,
            "editing": true,
            "reason": "edited",
        });
        Box::pin(void_in_unit(ctx, input)).await?;
        Ok(())
    }

    /// The new version `id` is saved: link both, and hand the payments over.
    pub(crate) async fn finish(&self, ctx: &Ctx, id: Uuid, d: &Draft) -> Result<()> {
        let old = records::get(ctx, &INVOICE, self.id).await?;
        // a draft is taken back only now; a posted version went before the new one was posted
        if st::str_of(&old, "state") != Some("void") {
            self.release(ctx).await?;
        }
        self.check_goods(ctx).await?;
        records::modify(ctx, &INVOICE, self.id, |_| {
            st::rec(json!({
                "replaced_by": id.to_string(),
                "paid_minor": "0",
                "paid_doc_minor": "0",
            }))
        })
        .await?;
        let new = records::get(ctx, &INVOICE, id).await?;
        let number = st::str_of(&new, "number").unwrap_or("");
        sarbast_money::instalments::move_plans(ctx, self.id, id, number).await?;
        let mut moved: i128 = 0;
        for p in &self.paid {
            moved += match st::minor_of(p, "settled_minor") {
                0 => st::minor_of(p, "amount_minor"),
                s => s,
            };
            records::modify(ctx, &PAYMENT, st::id_of(p)?, |_| {
                st::rec(json!({ "invoice": id.to_string() }))
            })
            .await?;
        }
        if moved > 0 {
            let owes = match &d.doc {
                Some(c) if c.owed.is_some() => c.total_minor,
                _ => d.total,
            };
            if moved > owes {
                return Err(field_err(
                    Code::Validation,
                    "lines",
                    "invoice.edit.below_paid",
                    "more than the new total was already paid; give the difference back first",
                ));
            }
            records::modify(ctx, &INVOICE, id, |cur| {
                st::rec(Value::Object(payments::paid_after(cur, moved)))
            })
            .await?;
        }
        let links = json!({ "owner_kind": "invoice", "owner_id": self.id.to_string() });
        for l in st::list_all(ctx, "setup", "attachment_link", Some(links), &[]).await? {
            st::update(
                ctx,
                "setup",
                "attachment_link",
                st::id_of(&l)?,
                st::version_of(&l),
                &st::rec(json!({ "owner_id": id.to_string() })),
                &[],
            )
            .await?;
        }
        Ok(())
    }

    /// Goods taken back that the new version did not bring again must still have been there: an
    /// edit never leaves a warehouse further short than it was, unless short stock is allowed.
    async fn check_goods(&self, ctx: &Ctx) -> Result<()> {
        for (item, place, qty, before) in &self.came_in {
            if on_hand_in(ctx, *item, *place).await? < (*before).min(Decimal::ZERO)
                && !moves::negative_allowed(ctx).await?
            {
                let rec = st::get(ctx, "stock", "item", *item).await?;
                return Err(moves::short_stock(&rec, *before, *qty));
            }
        }
        Ok(())
    }

    /// A foreign debt that is now paid off keeps no base value behind.
    pub(crate) async fn clear_residue(&self, ctx: &Ctx, id: Uuid, d: &Draft) -> Result<()> {
        if let Some(unit) = self.owed {
            let source = format!("edit:{id}");
            sarbast_money::exchange::clear_residue(ctx, d.party, unit, &d.date, &source).await?;
        }
        Ok(())
    }
}

/// `payments` of a save: how the invoice is settled there and then. Only for a posted one.
pub(crate) fn payments_input(input: &Value, post: bool) -> Result<Vec<Value>> {
    let rows = match input.get("payments") {
        None | Some(Value::Null) => return Ok(Vec::new()),
        Some(Value::Array(a)) => a.clone(),
        Some(_) => vec![Value::Null; MAX_PAYMENTS + 1],
    };
    if rows.len() > MAX_PAYMENTS || (!post && !rows.is_empty()) {
        return Err(field_err(
            Code::Validation,
            "payments",
            "validation",
            "only a posted invoice takes payments, twenty at most",
        ));
    }
    Ok(rows)
}

/// What goes back to a walk-in customer: the return's value. Without a chosen account it comes out
/// of the money the sale took (never a cheque, only the return's own currency), each account and way
/// capped at what it received less what earlier returns paid back out of it; when that does not cover
/// the value the return is refused and the user picks the account. Empty for a named party.
pub(crate) async fn walk_in_refund(
    ctx: &Ctx,
    party: Uuid,
    sale: Uuid,
    unit: Option<Uuid>,
    amount: i128,
    chosen: Option<Uuid>,
) -> Result<Vec<Value>> {
    let who = st::get(ctx, "party", "party", party).await?;
    if amount <= 0 || st::str_of(&who, "code") != Some(WALK_IN) {
        return Ok(Vec::new());
    }
    let row = |account: Uuid, minor: i128, method: &str| {
        json!({
            "account_id": account.to_string(),
            "amount_minor": minor.to_string(),
            "method": method,
        })
    };
    if let Some(account) = chosen {
        let held = st::get(ctx, "money", "cash_account", account).await?;
        if st::uuid_of(&held, "unit") != unit {
            return Err(field_err(
                Code::Validation,
                "refund_account_id",
                "invoice.walk_in_refund",
                "the money goes back in the currency of the return",
            ));
        }
        let method = if st::str_of(&held, "kind") == Some("bank") {
            "transfer"
        } else {
            "cash"
        };
        return Ok(vec![row(account, amount, method)]);
    }
    // money in by (account, way), less what has already gone back that way
    let mut held: Vec<((Uuid, String), i128)> = Vec::new();
    let mut add = |p: &Record, sign: i128| {
        let method = st::str_of(p, "method").unwrap_or("cash");
        if method == "cheque" || st::uuid_of(p, "unit") != unit {
            return;
        }
        if let Some(account) = st::uuid_of(p, "cash_account") {
            let key = (account, method.to_string());
            let minor = sign * st::minor_of(p, "amount_minor");
            match held.iter_mut().find(|(k, _)| *k == key) {
                Some((_, sum)) => *sum += minor,
                None => held.push((key, minor)),
            }
        }
    };
    for p in posted_payments(ctx, sale).await? {
        add(&p, 1);
    }
    for back in returns_of(ctx, sale).await? {
        if let Ok(id) = st::id_of(&back) {
            for p in posted_payments(ctx, id).await? {
                add(&p, -1);
            }
        }
    }
    // a refund from an account the sale never used still counts against the whole
    let mut free: i128 = held.iter().map(|(_, sum)| sum).sum();
    let mut left = amount;
    let mut out = Vec::new();
    for ((account, method), sum) in held {
        let take = sum.min(left).min(free);
        if take > 0 {
            out.push(row(account, take, &method));
            left -= take;
            free -= take;
        }
    }
    if left > 0 {
        return Err(field_err(
            Code::Validation,
            "refund_account_id",
            "invoice.walk_in_refund",
            "the money of this sale does not cover the return: choose where to pay it back from",
        ));
    }
    Ok(out)
}

async fn posted_payments(ctx: &Ctx, invoice: Uuid) -> Result<Vec<Record>> {
    let of = json!({ "invoice": invoice.to_string(), "state": "posted" });
    st::list_all(ctx, "money", "payment", Some(of), &["date", "number"]).await
}

/// Record the payments given with the invoice, in the same transaction. Every one goes through the
/// normal receipt or payment, so its entry, number and cheque are the same as if entered later.
pub(crate) async fn settle(ctx: &Ctx, id: Uuid, d: &Draft, rows: &[Value]) -> Result<()> {
    let kind = if matches!(d.kind.as_str(), "sale" | "purchase_return") {
        "receipt"
    } else {
        "payment"
    };
    // taking money at the till is part of selling; paying it out is not
    if kind == "payment" && !rows.is_empty() {
        sarbast_posting::shop_roles::require_money(ctx, "sb_money.payment.save").await?;
    }
    for (i, row) in rows.iter().enumerate() {
        let mut p = row.clone();
        let Some(o) = p.as_object_mut() else {
            return Err(field_err(
                Code::Validation,
                &format!("payments.{i}"),
                "validation",
                "a payment is an object",
            ));
        };
        o.insert("kind".into(), json!(kind));
        o.insert("party_id".into(), json!(d.party.to_string()));
        o.insert("invoice_id".into(), json!(id.to_string()));
        if in_str(row, "date").is_none() {
            o.insert("date".into(), json!(d.date));
        }
        // one key per payment: the invoice's own key would answer the first one again
        let mut own = ctx.clone();
        own.idempotency_key = ctx
            .idempotency_key
            .as_deref()
            .filter(|k| !k.is_empty())
            .map(|k| format!("{k}:pay{i}"));
        if let Err(mut e) = Box::pin(payments::save_in_open_unit(&own, &p)).await {
            for f in &mut e.errors {
                if !f.path.starts_with('/') {
                    f.path = format!("payments.{i}.{}", f.path);
                }
            }
            if e.errors.is_empty() {
                e.errors.push(FieldError::new(
                    format!("payments.{i}"),
                    e.code.as_str().to_string(),
                    "this payment could not be saved",
                ));
            }
            return Err(e);
        }
    }
    let inv = st::get(ctx, APP, "invoice", id).await?;
    let open = st::minor_of(&inv, "total_minor") - st::minor_of(&inv, "paid_minor");
    let party = st::get(ctx, "party", "party", d.party).await?;
    if open > 0 && d.post && st::str_of(&party, "code") == Some(WALK_IN) {
        return Err(field_err(
            Code::Validation,
            "party_id",
            "invoice.walk_in_debt",
            "choose a contact when part of the invoice stays unpaid",
        ));
    }
    Ok(())
}
