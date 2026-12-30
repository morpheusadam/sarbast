//! One shop of a file, with the figures Zhmeryar itself shows for it.

use std::collections::{BTreeMap, HashMap, HashSet};

use rust_decimal::Decimal;
use serde_json::{Map, Value, json};

use crate::source::{
    Account, Category, Claim, Company, Customer, Expense, Invoice, Item, Journal, Movement,
    Payment, Product, Source, Transaction, Warehouse,
};

/// Zhmeryar knows two currencies. Its `IRR` is what the owner reads as Toman.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Cur {
    Local,
    Usd,
}

impl Cur {
    pub fn key(self) -> &'static str {
        match self {
            Cur::Local => "IRR",
            Cur::Usd => "USD",
        }
    }
}

pub struct Shop<'a> {
    pub company: &'a Company,
    pub rial: bool,
    pub totals: Option<&'a Value>,
    pub images: &'a [(String, String)],
    pub categories: Vec<&'a Category>,
    pub accounts: Vec<&'a Account>,
    pub warehouses: Vec<&'a Warehouse>,
    pub products: Vec<&'a Product>,
    pub customers: Vec<&'a Customer>,
    /// Stock on hand by product and warehouse, zero rows left out.
    pub levels: BTreeMap<(i64, i64), Decimal>,
    pub movements: Vec<&'a Movement>,
    pub invoices: Vec<&'a Invoice>,
    pub items: HashMap<i64, Vec<&'a Item>>,
    pub payments: Vec<&'a Payment>,
    pub expenses: Vec<&'a Expense>,
    pub journals: Vec<&'a Journal>,
    pub lines: HashMap<i64, Vec<&'a Transaction>>,
    /// The people of the old shop besides its owner.
    pub staff: Vec<Staff>,
    pub open_claims: Vec<&'a Claim>,
}

/// Someone who worked in the old shop. No account and no password comes over: the owner invites them.
#[derive(Debug, Clone, serde::Serialize, PartialEq, Eq)]
pub struct Staff {
    pub name: String,
    pub email: Option<String>,
    /// The job suggested here (`STAFF_ROLES` of the screens).
    pub role: &'static str,
}

/// Never more than before and never an owner; what is not known gets the job with the fewest rights
/// (a storekeeper takes no money and sees no cost).
pub fn suggested_role(old: Option<&str>) -> &'static str {
    match old {
        Some("owner" | "admin") => "manager",
        _ => "storekeeper",
    }
}

impl Invoice {
    /// Counts in stock and debts.
    pub fn active(&self) -> bool {
        !matches!(self.status.as_str(), "draft" | "cancelled")
    }

    pub fn is_sale(&self) -> bool {
        self.r#type != "purchase"
    }
}

impl Payment {
    pub fn is_receipt(&self) -> bool {
        self.r#type == "receipt"
    }

    pub fn cheque(&self) -> Option<&str> {
        // an old cheque without a state was booked at once, like a cleared one
        (self.method == "check").then(|| self.check_status.as_deref().unwrap_or("cleared"))
    }

    pub fn bounced(&self) -> bool {
        self.cheque() == Some("bounced")
    }
}

/// The balance sign of an account: assets and expenses grow with a debit.
pub fn debit_grows(kind: &str) -> bool {
    matches!(kind, "asset" | "expense")
}

impl<'a> Shop<'a> {
    pub fn of(src: &'a Source, id: i64) -> Option<Shop<'a>> {
        let t = &src.tables;
        let company = t.companies.iter().find(|c| c.id == id)?;
        macro_rules! mine {
            ($list:ident) => {
                t.$list.iter().filter(|r| r.company_id == id).collect()
            };
        }
        let mut s = Shop {
            company,
            rial: src.rial,
            totals: src.totals.as_ref(),
            images: &src.images,
            categories: mine!(categories),
            accounts: mine!(accounts),
            warehouses: mine!(warehouses),
            products: mine!(products),
            customers: mine!(customers),
            levels: BTreeMap::new(),
            movements: mine!(movements),
            invoices: mine!(invoices),
            items: HashMap::new(),
            payments: mine!(payments),
            expenses: mine!(expenses),
            journals: mine!(journals),
            lines: HashMap::new(),
            staff: Vec::new(),
            open_claims: t
                .claims
                .iter()
                .filter(|c| c.company_id == id && c.status == "pending")
                .collect(),
        };
        for l in t.stock_levels.iter().filter(|l| l.company_id == id) {
            if !l.quantity.is_zero() {
                *s.levels.entry((l.product_id, l.warehouse_id)).or_default() += l.quantity;
            }
        }
        // as the export does: a whole-program backup also holds other people's accounts, and only
        // who moved this company's stock is known to have worked here
        let workers: HashSet<i64> = s.movements.iter().filter_map(|m| m.user_id).collect();
        s.staff = (t.users.iter())
            .filter(|u| company.user_id != Some(u.id) && workers.contains(&u.id))
            .map(|u| Staff {
                name: u.name.clone(),
                email: u.email.clone(),
                role: suggested_role(u.role.as_deref()),
            })
            .collect();
        for i in &t.items {
            s.items.entry(i.invoice_id).or_default().push(i);
        }
        for v in s.items.values_mut() {
            v.sort_by_key(|i| (i.order, i.id));
        }
        for l in t.transactions.iter().filter(|l| l.company_id == id) {
            if let Some(j) = l.journal_entry_id {
                s.lines.entry(j).or_default().push(l);
            }
        }
        Some(s)
    }

    /// The currency a stored code stands for; an empty one is the currency of the shop.
    pub fn cur(&self, code: Option<&str>) -> Cur {
        match code.unwrap_or(&self.company.currency) {
            "USD" => Cur::Usd,
            _ => Cur::Local,
        }
    }

    /// A currency code this import cannot read, if there is one.
    pub fn unknown_currency(&self) -> Option<&str> {
        let codes = [self.company.currency.as_str()].into_iter().chain(
            (self.invoices.iter().map(|r| &r.currency))
                .chain(self.payments.iter().map(|r| &r.currency))
                .chain(self.accounts.iter().map(|r| &r.currency))
                .chain(self.expenses.iter().map(|r| &r.currency))
                .filter_map(|c| c.as_deref()),
        );
        codes
            .into_iter()
            .find(|c| !matches!(*c, "IRR" | "IRT" | "USD"))
    }

    pub fn uses_dollars(&self) -> bool {
        let usd = |c: &Option<String>| self.cur(c.as_deref()) == Cur::Usd;
        self.invoices.iter().any(|r| usd(&r.currency))
            || self.payments.iter().any(|r| usd(&r.currency))
            || self.accounts.iter().any(|r| usd(&r.currency))
            || self.expenses.iter().any(|r| usd(&r.currency))
            || self.movements.iter().any(|r| usd(&r.currency))
            || (self.products.iter()).any(|r| usd(&r.currency) && !r.cost_price.is_zero())
            || (self.lines.values().flatten()).any(|r| usd(&r.currency))
    }

    /// What a payment takes off its invoice, in the currency of the invoice.
    pub fn settled(&self, p: &Payment) -> Decimal {
        p.invoice_amount.unwrap_or(p.amount)
    }

    /// `(customer, currency)` -> what Zhmeryar shows as owed by the customer, and beside it what
    /// the shop still owes on purchases, which Zhmeryar never added up.
    pub fn balances(&self) -> BTreeMap<(i64, Cur), (Decimal, Decimal)> {
        let mut out: BTreeMap<(i64, Cur), (Decimal, Decimal)> = BTreeMap::new();
        let by_id: HashMap<i64, &Invoice> = self.invoices.iter().map(|i| (i.id, *i)).collect();
        for i in self.invoices.iter().filter(|i| i.active()) {
            let Some(c) = i.customer_id else { continue };
            let b = out.entry((c, self.cur(i.currency.as_deref()))).or_default();
            if i.is_sale() {
                b.0 += i.total;
            } else {
                b.1 += i.total;
            }
        }
        // Zhmeryar counts no money against a draft or a cancelled invoice
        for p in self.payments.iter().filter(|p| !p.bounced()) {
            let Some(i) = (p.invoice_id)
                .and_then(|i| by_id.get(&i))
                .filter(|i| i.active())
            else {
                continue;
            };
            let Some(c) = i.customer_id else { continue };
            let b = out.entry((c, self.cur(i.currency.as_deref()))).or_default();
            let v = self.settled(p) * Decimal::from(if p.is_receipt() { -1 } else { 1 });
            if i.is_sale() {
                b.0 += v;
            } else {
                b.1 -= v;
            }
        }
        for j in self.journals.iter().filter(|j| j.status == "posted") {
            for l in self.lines.get(&j.id).into_iter().flatten() {
                let Some(c) = l.customer_id else { continue };
                let b = out.entry((c, self.cur(l.currency.as_deref()))).or_default();
                b.0 += if l.r#type == "debit" {
                    l.amount
                } else {
                    -l.amount
                };
            }
        }
        out
    }

    /// Account id -> how far its documents alone move it (in the way its own balance is signed).
    pub fn account_moves(&self) -> HashMap<i64, Decimal> {
        let kind: HashMap<i64, bool> = (self.accounts.iter())
            .map(|a| (a.id, debit_grows(&a.r#type)))
            .collect();
        let mut out: HashMap<i64, Decimal> = HashMap::new();
        let mut add = |account: i64, debit: bool, v: Decimal| {
            let up = kind.get(&account).copied().unwrap_or(true) == debit;
            *out.entry(account).or_default() += if up { v } else { -v };
        };
        for p in &self.payments {
            if !matches!(p.cheque(), Some("pending" | "bounced")) {
                add(p.account_id, p.is_receipt(), p.amount);
            }
        }
        for e in &self.expenses {
            add(e.account_id, false, e.amount);
        }
        for j in self.journals.iter().filter(|j| j.status == "posted") {
            for l in self.lines.get(&j.id).into_iter().flatten() {
                if let Some(a) = l.account_id {
                    add(a, l.r#type == "debit", l.amount);
                }
            }
        }
        out
    }

    /// Money received or paid on a draft or cancelled invoice: Zhmeryar leaves it out of every
    /// balance, here it stays with the person it came from.
    fn void_payments(&self) -> usize {
        let void: HashSet<i64> = (self.invoices.iter().filter(|i| !i.active()))
            .map(|i| i.id)
            .collect();
        (self.payments.iter())
            .filter(|p| !p.bounced() && p.invoice_id.is_some_and(|i| void.contains(&i)))
            .count()
    }

    /// Parts of the company that have no place here (yet): the note and what it was.
    pub fn left_behind(&self) -> Vec<(&'static str, String)> {
        let c = self.company;
        let mut out: Vec<(&'static str, String)> = (self.staff.iter())
            .map(|u| ("users_not_created", u.name.clone()))
            .collect();
        for (note, kind, path) in [
            ("logo_not_taken", "logo", &c.logo),
            ("stamp_not_taken", "stamp", &c.stamp_image),
            ("signature_not_taken", "signature", &c.signature_image),
        ] {
            // a database backup holds only a path inside the old program; an export has the picture
            if path.is_some() && !self.images.iter().any(|(k, _)| k == kind) {
                out.push((note, String::new()));
            }
        }
        out
    }

    /// First and last day of its documents.
    pub fn span(&self) -> Option<(String, String)> {
        let days = (self.invoices.iter().map(|r| &r.issue_date))
            .chain(self.payments.iter().map(|r| &r.payment_date))
            .chain(self.expenses.iter().map(|r| &r.expense_date))
            .chain(self.movements.iter().map(|r| &r.movement_date))
            .chain(self.journals.iter().map(|r| &r.entry_date))
            .map(|d| day(d));
        let days: Vec<String> = days.filter(|d| !d.is_empty()).collect();
        Some((days.iter().min()?.clone(), days.iter().max()?.clone()))
    }

    /// What the owner sees before saying yes.
    pub fn preview(&self) -> Value {
        let of = |st: &str| self.invoices.iter().filter(|i| i.status == st).count();
        let entries = |st: &str| self.journals.iter().filter(|j| j.status == st).count();
        let mut sums: BTreeMap<&str, Decimal> = BTreeMap::new();
        for ((_, c), (owed, due)) in self.balances() {
            if c == Cur::Local {
                *sums.entry("owed_by_customers").or_default() += owed;
                *sums.entry("owed_on_purchases").or_default() += due;
            }
        }
        for i in self.invoices.iter().filter(|i| i.active()) {
            if self.cur(i.currency.as_deref()) == Cur::Local {
                let k = if i.is_sale() { "sales" } else { "purchases" };
                *sums.entry(k).or_default() += i.total;
            }
        }
        let mut notes = Map::new();
        for (k, n) in [
            ("drafts", of("draft")),
            ("cancelled", of("cancelled")),
            (
                "no_customer",
                self.invoices
                    .iter()
                    .filter(|i| i.customer_id.is_none())
                    .count(),
            ),
            (
                "unknown_payer",
                self.payments
                    .iter()
                    .filter(|p| p.invoice_id.is_none())
                    .count(),
            ),
            ("journal_drafts", entries("draft")),
            ("journal_cancelled", entries("cancelled")),
            ("open_claims", self.open_claims.len()),
            ("void_invoice_payment", self.void_payments()),
        ] {
            if n > 0 {
                notes.insert(k.into(), json!(n));
            }
        }
        for (k, _) in self.left_behind() {
            let n = notes.get(k).and_then(Value::as_u64).unwrap_or(0);
            notes.insert(k.into(), json!(n + 1));
        }
        let span = self.span();
        json!({
            "id": self.company.id.to_string(),
            "name": self.company.name,
            "from": span.as_ref().map(|s| &s.0),
            "to": span.as_ref().map(|s| &s.1),
            "counts": {
                "customers": self.customers.len(),
                "products": self.products.len(),
                "warehouses": self.warehouses.len(),
                "sales": self.invoices.iter().filter(|i| i.is_sale()).count(),
                "purchases": self.invoices.iter().filter(|i| !i.is_sale()).count(),
                "payments": self.payments.len(),
                "expenses": self.expenses.len(),
                "accounts": self.accounts.len(),
                "journals": self.journals.len(),
            },
            "sums": sums.iter().map(|(k, v)| (k.to_string(), json!(v.round_dp(0).normalize().to_string()))).collect::<Map<_, _>>(),
            "dollars": self.uses_dollars(),
            "rate": (!self.company.usd_to_irr.is_zero())
                .then(|| self.company.usd_to_irr.normalize().to_string()),
            "notes": notes,
        })
    }
}

/// `YYYY-MM-DD` of a stored date or time; empty when it is not one.
pub fn day(s: &str) -> String {
    let d: String = s.chars().take(10).collect();
    let b = d.as_bytes();
    let ok = b.len() == 10 && b[4] == b'-' && b[7] == b'-' && d != "0000-00-00";
    if ok { d } else { String::new() }
}

#[cfg(test)]
mod tests {
    use super::suggested_role;

    #[test]
    fn an_old_job_never_grows() {
        assert_eq!(suggested_role(Some("owner")), "manager");
        assert_eq!(suggested_role(Some("admin")), "manager");
        for unknown in [None, Some(""), Some("boss"), Some("Owner ")] {
            assert_eq!(suggested_role(unknown), "storekeeper", "{unknown:?}");
        }
    }
}
