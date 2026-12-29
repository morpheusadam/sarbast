//! A return is priced, and put where, as the invoice it takes back told: the same currency at the
//! same frozen rate, the same tax, and the same part of what each line actually cost. The last
//! units returned take what rounding left, so a full return gives back exactly what was charged.

use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use sarbast_party::util::{date_part, dec_of};
use sarbast_posting::tax::line_tax_checked;
use sarbast_posting::{Code, st};
use serde_json::Value;
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::{FieldError, Result};
use uuid::Uuid;

use super::{
    APP, DocCur, DocLine, Line, Owed, has_rate, is_code, key_of, line_key, line_minor, lines_of,
    returns_of,
};

fn seq_of(line: &Record) -> Option<i64> {
    line.get("seq").and_then(Value::as_i64)
}

/// The invoice being returned, with what earlier returns took of it.
pub(super) struct Origin {
    head: Record,
    lines: Vec<Record>,
    earlier: Vec<Record>,
}

/// The part of `whole` that belongs to the units `from..from + take` of `qty`; the parts of all
/// units add up to `whole`.
fn share(whole: i128, from: Decimal, take: Decimal, qty: Decimal) -> i128 {
    let upto = |n: Decimal| {
        let v = Decimal::from_i128_with_scale(whole, 0) * n / qty;
        v.floor().to_i128().unwrap_or(0)
    };
    upto(from + take) - upto(from)
}

impl Origin {
    /// `None` when there is no such invoice (the check of the return says so), and outside Sales &
    /// Inventory, where a return is priced like any invoice unless its original is owed in another
    /// currency. `replaces` is the older version of this return, which does not count.
    pub(super) async fn load(
        ctx: &Ctx,
        id: Uuid,
        replaces: Option<Uuid>,
        shop: bool,
    ) -> Result<Option<Origin>> {
        let head = match st::get(ctx, APP, "invoice", id).await {
            Ok(r) => r,
            Err(e) if is_code(&e, Code::NotFound) => return Ok(None),
            Err(e) => return Err(e),
        };
        if !shop && st::uuid_of(&head, "owed_unit").is_none() {
            return Ok(None);
        }
        let mut earlier = Vec::new();
        for r in returns_of(ctx, id).await? {
            let other = st::id_of(&r)?;
            if Some(other) != replaces {
                earlier.extend(lines_of(ctx, other).await?);
            }
        }
        Ok(Some(Origin {
            head,
            lines: lines_of(ctx, id).await?,
            earlier,
        }))
    }

    pub(super) fn warehouse(&self) -> Option<Uuid> {
        st::uuid_of(&self.head, "warehouse")
    }

    /// The warehouse of the line given back (the one named, else the first of the item), when
    /// that line had one of its own.
    pub(super) fn warehouse_of(
        &self,
        item: Option<Uuid>,
        words: &str,
        named: Option<i64>,
    ) -> Option<Uuid> {
        let key = line_key(item, words);
        let mut of_item = self.lines.iter().filter(|l| key_of(l) == key);
        of_item
            .clone()
            .find(|l| seq_of(l) == named)
            .or_else(|| of_item.next())
            .and_then(|l| st::uuid_of(l, "warehouse"))
    }

    /// Price the lines of the return. A line of a foreign debt, or one that names no price, gets
    /// its part of the original line; a price the user gave stands, with the original tax percent.
    /// The answer is the document currency when the debt is owed in one.
    pub(super) async fn price(
        &self,
        ctx: &Ctx,
        input: &Value,
        raw: &[Value],
        lines: &mut [Line],
        errs: &mut Vec<FieldError>,
    ) -> Result<Option<DocCur>> {
        let owed = st::uuid_of(&self.head, "owed_unit");
        if owed.is_none() && input.get("owed_in_doc").and_then(Value::as_bool) == Some(true) {
            errs.push(FieldError::new(
                "doc_unit",
                "invoice.return.currency",
                "a return is in the money of its invoice",
            ));
            return Ok(None);
        }
        let mut used = self.used();
        let (mut doc_net, mut doc_discount, mut doc_tax) = (0, 0, 0);
        for (i, (l, typed)) in lines.iter_mut().zip(raw).enumerate() {
            let chunks = self.allocate(&line_key(l.item, &l.name), l.qty, l.return_seq, &mut used);
            // the line it came from is kept, so a later return knows what is left of which line
            let from = match chunks[..] {
                [(at, _, take)] if take == l.qty => seq_of(&self.lines[at]),
                _ => None,
            };
            if l.return_seq.is_some() && l.return_seq != from {
                errs.push(FieldError::new(
                    format!("lines.{i}.qty"),
                    "invoice.return.qty",
                    "more than what is left to return of this line",
                ));
            }
            l.return_seq = from;
            let Some((first, _, _)) = chunks.first().copied() else {
                continue;
            };
            let first = &self.lines[first];
            let rate = has_rate(first).then(|| dec_of(first, "tax_rate"));
            let ours = owed.is_none() && !matches!(line_minor(typed, "unit_price_minor"), Ok(None));
            if ours {
                if typed.get("tax_rate").is_none_or(Value::is_null)
                    && let Some(rate) = rate
                {
                    l.tax_rate = rate;
                    l.tax = line_tax_checked(l.total, rate)?;
                }
                continue;
            }
            let (mut total, mut discount, mut tax) = (0, 0, 0);
            let (mut in_doc, mut off_doc) = (0, 0);
            for (at, from, take) in chunks {
                let o = &self.lines[at];
                let qty = dec_of(o, "qty");
                let part = |field: &str| share(st::minor_of(o, field), from, take, qty);
                total += part("line_total_minor");
                discount += part("discount_minor");
                tax += part("tax_minor");
                if owed.is_some() {
                    in_doc += part("doc_total_minor");
                    off_doc += part("doc_discount_minor");
                    let all = st::minor_of(o, "doc_total_minor");
                    let line_tax = line_tax_checked(all, dec_of(o, "tax_rate"))?;
                    doc_tax += share(line_tax, from, take, qty);
                }
            }
            l.price = st::minor_of(first, "unit_price_minor");
            l.total = total;
            l.discount = discount;
            l.tax = tax;
            l.spread = 0;
            l.pack = None;
            if let Some(rate) = rate {
                l.tax_rate = rate;
            }
            if owed.is_some() {
                l.doc = Some(DocLine {
                    price: st::minor_of(first, "doc_price_minor"),
                    discount: off_doc,
                    total: in_doc,
                });
                doc_net += in_doc;
                doc_discount += off_doc;
            }
        }
        let Some(unit) = owed else {
            return Ok(None);
        };
        let code = st::get(ctx, "ledger", "unit", unit).await?;
        let text = |field: &str| st::str_of(&self.head, field).map(str::to_string);
        let day = date_part(&self.head, "rate_date");
        Ok(Some(DocCur {
            unit,
            rate: sarbast_posting::DocRate {
                doc_unit: st::str_of(&code, "code").unwrap_or("").to_string(),
                rate: text("rate").unwrap_or_default(),
                source: text("rate_source").unwrap_or_else(|| "manual".into()),
                date: (!day.is_empty()).then_some(day),
                at: text("rate_at"),
            },
            total_minor: doc_net + doc_tax,
            owed: Some(Owed {
                subtotal: doc_net + doc_discount,
                discount: doc_discount,
                tax: doc_tax,
            }),
        }))
    }

    /// How much of each original line earlier returns took. Those that name their line go first.
    fn used(&self) -> Vec<Decimal> {
        let mut used = vec![Decimal::ZERO; self.lines.len()];
        let named = |r: &&Record| r.get("return_seq").and_then(Value::as_i64);
        let first = self.earlier.iter().filter(|r| named(r).is_some());
        for r in first.chain(self.earlier.iter().filter(|r| named(r).is_none())) {
            self.allocate(&key_of(r), dec_of(r, "qty"), named(&r), &mut used);
        }
        used
    }

    /// What is left to return of each line, in line order.
    pub(super) fn left(&self) -> Vec<Decimal> {
        let used = self.used();
        self.lines
            .iter()
            .zip(used)
            .map(|(l, gone)| dec_of(l, "qty") - gone)
            .collect()
    }

    /// Take `qty` of the item from the original lines, the `named` one first and then in line
    /// order, after what `used` says is gone: `(line, from, how many)`.
    fn allocate(
        &self,
        key: &str,
        qty: Decimal,
        named: Option<i64>,
        used: &mut [Decimal],
    ) -> Vec<(usize, Decimal, Decimal)> {
        let mut need = qty;
        let mut out = Vec::new();
        let mut order: Vec<(usize, &Record)> = self.lines.iter().enumerate().collect();
        order.sort_by_key(|(_, l)| named.is_none() || seq_of(l) != named);
        for (i, l) in order {
            let take = need.min(dec_of(l, "qty") - used[i]);
            if take > Decimal::ZERO && key_of(l) == key {
                out.push((i, used[i], take));
                used[i] += take;
                need -= take;
            }
        }
        out
    }
}
