//! Books a Zhmeryar shop again in Sarbast: every document with its own number and date, through the
//! same code that books a document typed by hand, all in one transaction. Then both sets of books
//! are compared, figure by figure.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::atomic::{AtomicU32, Ordering};

use rust_decimal::prelude::ToPrimitive;
use rust_decimal::{Decimal, RoundingStrategy};
use sarbast_party::util::phone_ok;
use sarbast_posting::{AccountRef, DocRate, EntryDraft, LineDraft, keys, st};
use sarbast_setup::art;
use sarbast_setup::settings::{valid_color, valid_email, valid_website};
use sarbast_stock::moves::{self, Move};
use sarbast_trade::invoice::{self, Ready, ReadyLine};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::{Error, Result};
use uuid::Uuid;

use crate::shop::{Cur, Shop, day, debit_grows};
use crate::source::{Customer, Expense, Invoice, Item, Journal, Movement, Payment};

/// `source_kind` of everything this import books by itself.
const SOURCE: &str = "import.zhmeryar";
/// The document of what the stock is corrected by at the end.
const STOCK_DOC: &str = "ZH-STOCK";
/// Examples kept for each note of the report.
const SAMPLES: usize = 20;

/// How far a run is, read by the status call while it works.
#[derive(Debug, Default)]
pub struct Progress {
    pub done: AtomicU32,
    pub total: AtomicU32,
}

struct Unit {
    id: Uuid,
    code: String,
    scale: u32,
}

/// An invoice as it stands in Sarbast now.
struct Booked {
    id: Uuid,
    party: Uuid,
    sale: bool,
    cur: Cur,
    /// A draft or a cancelled one.
    void: bool,
    /// What is still open, in minor units of its currency; 0 when it cannot be settled.
    open: i128,
    /// The same as Zhmeryar kept it, with its hundredths.
    left: Decimal,
}

pub struct Run<'a> {
    ctx: &'a Ctx,
    shop: &'a Shop<'a>,
    progress: &'a Progress,
    id: Uuid,
    base: Unit,
    usd: Option<Unit>,
    /// Base units (whole ones, not minor) for one unit of Zhmeryar's local money.
    factor: Decimal,
    /// Zhmeryar's local money for one dollar, where a document froze no rate of its own.
    rate: Decimal,
    /// The party that stands for payments without an invoice.
    unknown_name: String,
    parties: HashMap<i64, Uuid>,
    products: HashMap<i64, Uuid>,
    warehouses: HashMap<i64, Uuid>,
    /// Zhmeryar account -> (cash account if money moves through it, chart account).
    accounts: HashMap<i64, (Option<Uuid>, Uuid)>,
    categories: HashMap<i64, Uuid>,
    invoices: HashMap<i64, Booked>,
    unknown: Option<Uuid>,
    codes: HashSet<String>,
    notes: BTreeMap<&'static str, (usize, Vec<String>)>,
}

fn round(v: Decimal) -> i128 {
    v.round_dp_with_strategy(0, RoundingStrategy::MidpointAwayFromZero)
        .to_i128()
        .unwrap_or(0)
}

fn refuse(code: &'static str, why: &str) -> Error {
    Error::unprocessable(code).detail(why.to_string())
}

fn cut(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

/// Persian and Arabic digits as ASCII.
fn ascii_digits(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            '۰'..='۹' => char::from(b'0' + (c as u32 - '۰' as u32) as u8),
            '٠'..='٩' => char::from(b'0' + (c as u32 - '٠' as u32) as u8),
            c => c,
        })
        .collect()
}

/// The unit of an item and, when Zhmeryar had its own word for it, that word.
fn uom(word: &str) -> (&'static str, Option<&str>) {
    match word.trim() {
        "" | "عدد" | "دانه" => ("piece", None),
        "کیلو" | "کیلوگرم" | "kg" => ("kg", None),
        "گرم" => ("gram", None),
        "متر" => ("meter", None),
        "جعبه" => ("box", None),
        w => ("piece", Some(w)),
    }
}

/// One thing that moves goods, in the order it is booked.
enum Goods<'a> {
    Invoice(&'a Invoice),
    /// A movement by hand and the change it made.
    Hand(&'a Movement, Decimal),
}

enum Money<'a> {
    Payment(&'a Payment),
    Expense(&'a Expense),
    Journal(&'a Journal),
}

impl<'a> Run<'a> {
    /// Check that these books can go into this company before anything is written.
    pub async fn prepare(
        ctx: &'a Ctx,
        shop: &'a Shop<'a>,
        rate: Option<Decimal>,
        unknown_name: String,
        progress: &'a Progress,
    ) -> Result<Run<'a>> {
        if let Some(c) = shop.unknown_currency() {
            return Err(refuse("import.currency", &format!("unknown currency {c}")));
        }
        let company = (st::list(ctx, "setup", "company", None, &[], 1).await?.pop())
            .ok_or_else(|| refuse("import.no_company", "set up the company first"))?;
        let of = |r: &sotun_store::Record| -> Result<Unit> {
            Ok(Unit {
                id: st::id_of(r)?,
                code: st::str_of(r, "code").unwrap_or("").to_string(),
                scale: st::int_of(r, "scale").unwrap_or(0) as u32,
            })
        };
        let base = st::uuid_of(&company, "base_unit")
            .ok_or_else(|| refuse("import.no_company", "the company has no currency"))?;
        let base = of(&st::get(ctx, "ledger", "unit", base).await?)?;
        let factor = match (base.code.as_str(), shop.rial) {
            ("IRT", false) | ("IRR", true) => Decimal::ONE,
            ("IRR", false) => Decimal::TEN,
            ("IRT", true) => Decimal::new(1, 1),
            _ => {
                return Err(refuse(
                    "import.base_currency",
                    "Zhmeryar keeps its books in Toman; the company must use Toman or Rial",
                ));
            }
        };
        let rate = Some(shop.company.usd_to_irr)
            .filter(|r| *r > Decimal::ZERO)
            .or(rate.filter(|r| *r > Decimal::ZERO));
        let usd = if shop.uses_dollars() {
            if rate.is_none() {
                return Err(refuse("import.rate_needed", "give the rate of the dollar"));
            }
            let f = json!({ "code": "USD" });
            let r = match st::find_one(ctx, "ledger", "unit", f).await? {
                Some(r) => r,
                None => {
                    let r = json!({ "code": "USD", "name": "US dollar", "kind": "currency", "scale": 2 });
                    st::create(ctx, "ledger", "unit", &st::rec(r), &[]).await?
                }
            };
            Some(of(&r)?)
        } else {
            None
        };
        let codes = (st::list_all(ctx, "ledger", "account", None, &[])
            .await?
            .iter())
        .filter_map(|r| st::str_of(r, "code").map(str::to_string))
        .collect();
        let steps = shop.customers.len()
            + shop.products.len()
            + shop.invoices.len()
            + shop.payments.len()
            + shop.expenses.len()
            + shop.journals.len()
            + shop
                .movements
                .iter()
                .filter(|m| m.invoice_id.is_none())
                .count();
        progress.total.store(steps as u32, Ordering::Relaxed);
        progress.done.store(0, Ordering::Relaxed);
        Ok(Run {
            ctx,
            shop,
            progress,
            id: Uuid::now_v7(),
            base,
            usd,
            factor,
            rate: rate.unwrap_or_default(),
            unknown_name,
            parties: HashMap::new(),
            products: HashMap::new(),
            warehouses: HashMap::new(),
            accounts: HashMap::new(),
            categories: HashMap::new(),
            invoices: HashMap::new(),
            unknown: None,
            codes,
            notes: BTreeMap::new(),
        })
    }

    /// Book everything and compare; must run inside a unit of work. Returns the report.
    pub async fn book(mut self) -> Result<Value> {
        self.plan_each_statement().await?;
        let company = self.relax_company().await?;
        for (k, what) in self.shop.left_behind() {
            self.note(k, what);
        }
        Box::pin(self.warehouses()).await?;
        Box::pin(self.parties()).await?;
        Box::pin(self.items()).await?;
        Box::pin(self.accounts()).await?;
        Box::pin(self.goods()).await?;
        Box::pin(self.levels()).await?;
        Box::pin(self.money()).await?;
        Box::pin(self.claims()).await?;
        self.restore_company(company).await?;
        Box::pin(self.report()).await
    }

    // ---- small helpers -------------------------------------------------------------------

    fn note(&mut self, key: &'static str, what: impl Into<String>) {
        let n = self.notes.entry(key).or_default();
        n.0 += 1;
        let what = what.into();
        if !what.is_empty() && n.1.len() < SAMPLES {
            n.1.push(what);
        }
    }

    fn step(&self) {
        self.progress.done.fetch_add(1, Ordering::Relaxed);
    }

    fn cur(&self, code: Option<&str>) -> Cur {
        self.shop.cur(code)
    }

    fn unit(&self, c: Cur) -> Result<&Unit> {
        match c {
            Cur::Local => Ok(&self.base),
            Cur::Usd => self.usd.as_ref().ok_or_else(Error::internal),
        }
    }

    /// Minor units of the currency the amount is in.
    fn minor(&self, v: Decimal, c: Cur) -> i128 {
        let scale = match c {
            Cur::Local => self.base.scale,
            Cur::Usd => self.usd.as_ref().map_or(2, |u| u.scale),
        };
        let v = if c == Cur::Local { v * self.factor } else { v };
        round(v * Decimal::from(10u64.pow(scale)))
    }

    fn rate_of(&self, r: Option<Decimal>) -> Decimal {
        r.filter(|r| *r > Decimal::ZERO).unwrap_or(self.rate)
    }

    /// The same amount in minor units of the base currency.
    fn in_base(&self, v: Decimal, c: Cur, rate: Option<Decimal>) -> i128 {
        match c {
            Cur::Local => self.minor(v, c),
            Cur::Usd => self.minor(v * self.rate_of(rate), Cur::Local),
        }
    }

    /// The last day of the shop's own books, for what has no day of its own.
    fn last_day(&self) -> String {
        self.shop.span().map(|s| s.1).unwrap_or_default()
    }

    async fn entry(
        &self,
        date: &str,
        memo: String,
        purpose: &str,
        source: String,
        lines: Vec<LineDraft>,
    ) -> Result<()> {
        if lines.is_empty() {
            return Ok(());
        }
        let d = EntryDraft {
            date: date.into(),
            memo: cut(&memo, 300),
            source_kind: SOURCE.into(),
            source_id: format!("{}:{source}", self.id),
            purpose: purpose.into(),
            lines,
            ..Default::default()
        };
        Box::pin(sarbast_posting::posting::post_numbered(
            self.ctx, d, "journal",
        ))
        .await?;
        Ok(())
    }

    fn side(account: AccountRef, unit: &str, amount: i128) -> LineDraft {
        if amount > 0 {
            LineDraft::dr(account, unit, amount)
        } else {
            LineDraft::cr(account, unit, -amount)
        }
    }

    /// Switches that would refuse history (goods sold before they were bought) are opened for the
    /// length of the import; the old values go back in [`Run::restore_company`].
    async fn relax_company(&mut self) -> Result<(Uuid, Value)> {
        let c = (st::list(self.ctx, "setup", "company", None, &[], 1)
            .await?
            .pop())
        .ok_or_else(Error::internal)?;
        let id = st::id_of(&c)?;
        let old = json!({ "allow_negative_stock": st::bool_of(&c, "allow_negative_stock") });
        let z = self.shop.company;
        let mut patch = json!({ "allow_negative_stock": true });
        let website = z.website.clone().filter(|w| valid_website(w.trim()));
        let email = z.email.clone().filter(|e| valid_email(e.trim()));
        let color = z.brand_color.clone().filter(|c| valid_color(c.trim()));
        for (k, v, max) in [
            ("phone", &z.phone, 40),
            ("address", &z.address, 300),
            ("tax_id", &z.tax_id, 60),
            ("registration_number", &z.registration_number, 60),
            ("email", &email, 200),
            ("website", &website, 200),
            ("brand_color", &color, 7),
        ] {
            if st::str_of(&c, k).is_none_or(|v| v.trim().is_empty())
                && let Some(v) = v.as_deref().map(str::trim).filter(|v| !v.is_empty())
            {
                patch[k] = json!(cut(v, max));
            }
        }
        let footer = z.invoice_footer.as_deref().map(str::trim);
        if let Some(footer) = footer.filter(|f| !f.is_empty()) {
            let mut print = (c.get("print_settings").filter(|v| v.is_object()))
                .cloned()
                .unwrap_or_else(|| json!({}));
            if print["footer_note"]
                .as_str()
                .is_none_or(|v| v.trim().is_empty())
            {
                if footer.chars().count() > 2000 {
                    self.note("footer_cut", footer);
                }
                print["footer_note"] = json!(cut(footer, 2000));
                patch["print_settings"] = print;
            } else {
                self.note("footer_not_taken", footer);
            }
        }
        self.pictures().await?;
        let v = st::version_of(&c);
        st::update(self.ctx, "setup", "company", id, v, &st::rec(patch), &[]).await?;
        Ok((id, old))
    }

    /// The logo, signature and stamp, where this company has none yet. A picture that is not a
    /// small PNG, JPEG or WebP is left behind, and the report says so.
    async fn pictures(&mut self) -> Result<()> {
        let have = art::get(self.ctx).await?;
        for (kind, data) in self.shop.images {
            if have[kind.as_str()] != "" {
                continue;
            }
            if art::clean(data).is_ok() {
                art::save(self.ctx, &json!({ "kind": kind, "data": data })).await?;
            } else {
                self.note("skipped_picture", kind.clone());
            }
        }
        Ok(())
    }

    async fn restore_company(&self, (id, old): (Uuid, Value)) -> Result<()> {
        let c = st::get(self.ctx, "setup", "company", id).await?;
        let v = st::version_of(&c);
        st::update(self.ctx, "setup", "company", id, v, &st::rec(old), &[]).await?;
        Ok(())
    }

    /// `code`, or `code-2`, `code-3`... when it is taken; the answer is taken from now on.
    fn free(taken: &mut HashSet<String>, code: &str) -> String {
        let mut c = code.to_string();
        let mut n = 1;
        while !taken.insert(c.clone()) {
            n += 1;
            c = format!("{code}-{n}");
        }
        c
    }

    async fn codes_of(&self, app: &str, model: &str) -> Result<HashSet<String>> {
        Ok(
            (st::list_all(self.ctx, app, model, None, &[]).await?.iter())
                .filter_map(|r| st::str_of(r, "code").map(str::to_string))
                .collect(),
        )
    }

    // ---- lists ---------------------------------------------------------------------------

    async fn warehouses(&mut self) -> Result<()> {
        let ctx = self.ctx;
        let mut taken = self.codes_of("stock", "warehouse").await?;
        let untouched = (st::list(ctx, "stock", "stock_move", None, &[], 1).await?).is_empty();
        for w in &self.shop.warehouses {
            let mut r = json!({ "name": cut(&w.name, 200), "active": true });
            if let Some(a) = &w.address {
                r["address"] = json!(cut(a, 300));
            }
            // the main warehouse of an empty company becomes the main one of the shop
            let id = if w.is_default && untouched {
                let id = moves::main_warehouse(ctx).await?;
                let v = st::version_of(&st::get(ctx, "stock", "warehouse", id).await?);
                st::update(ctx, "stock", "warehouse", id, v, &st::rec(r), &[]).await?;
                id
            } else {
                r["code"] = json!(Self::free(&mut taken, &cut(&w.code, 36)));
                r["active"] = json!(w.is_active);
                st::id_of(&st::create(ctx, "stock", "warehouse", &st::rec(r), &[]).await?)?
            };
            self.warehouses.insert(w.id, id);
        }
        Ok(())
    }

    async fn parties(&mut self) -> Result<()> {
        let mut taken = self.codes_of("party", "party").await?;
        let (mut buys, mut sells) = (HashSet::new(), HashSet::new());
        for i in &self.shop.invoices {
            if let Some(c) = i.customer_id {
                let side = if i.is_sale() { &mut buys } else { &mut sells };
                side.insert(c);
            }
        }
        for c in self.shop.customers.clone() {
            let kind = match (buys.contains(&c.id), sells.contains(&c.id)) {
                (false, true) => "supplier",
                (true, true) => "both",
                _ => "customer",
            };
            let code = c.customer_code.clone().unwrap_or(format!("ZH-{}", c.id));
            let approved = matches!(c.approval_status.as_deref(), None | Some("approved"));
            let mut r = st::rec(json!({
                "code": Self::free(&mut taken, &cut(&code, 36)),
                "name": cut(&c.name, 200),
                "kind": kind,
                "active": c.is_active && approved,
            }));
            let mut notes = Vec::new();
            let phone = c.phone.as_deref().map(ascii_digits);
            let mut phones: Vec<&str> = Vec::new();
            match phone.as_deref() {
                Some(p) if phone_ok(p) => {
                    r.insert("phone".into(), json!(p));
                    phones.push(p);
                }
                Some(p) => notes.push(p.to_string()),
                None => {}
            }
            for (k, v, max) in [
                ("email", &c.email, 120),
                ("address", &c.address, 2000),
                ("tax_id", &c.tax_id, 60),
            ] {
                if let Some(v) = v {
                    r.insert(k.into(), json!(cut(v, max)));
                }
            }
            if c.credit_limit > Decimal::ZERO {
                let limit = self.in_base(c.credit_limit, self.cur(None), None);
                r.insert("credit_limit_minor".into(), json!(limit.to_string()));
            }
            if !notes.is_empty() {
                r.insert("notes".into(), json!(notes.join("\n")));
            }
            for (k, v) in sarbast_party::search::norm_fields(&c.name, &phones) {
                r.insert(k.into(), v);
            }
            let norm = sarbast_party::search::NORM_ENGINE;
            let p = st::create(self.ctx, "party", "party", &r, norm).await?;
            self.parties.insert(c.id, st::id_of(&p)?);
            if c.approval_status.as_deref() == Some("pending") {
                self.sign_up(c).await?;
            }
            if !approved {
                self.note("not_approved", &c.name);
            }
            self.step();
        }
        Ok(())
    }

    /// A customer still waiting for approval also waits on the customer page's list.
    async fn sign_up(&self, c: &Customer) -> Result<()> {
        let v = json!({
            "name": cut(&c.name, 200),
            "mobile": cut(&ascii_digits(c.phone.as_deref().unwrap_or("-")), 20),
            "email": c.email.as_deref().map(|e| cut(e, 120)),
            "address": c.address.as_deref().map(|a| cut(a, 300)),
            "party": self.parties[&c.id].to_string(),
        });
        st::create(self.ctx, "portal", "registration", &st::rec(v), &[]).await?;
        Ok(())
    }

    /// Payments customers reported that nobody answered yet: they keep waiting here.
    async fn claims(&mut self) -> Result<()> {
        for c in self.shop.open_claims.clone() {
            let Some(b) = c.invoice_id.and_then(|i| self.invoices.get(&i)) else {
                continue;
            };
            let day = |d: &Option<String>| d.as_deref().map(day).filter(|d| !d.is_empty());
            let method = match c.method.as_str() {
                "check" => "cheque",
                "card" => "card",
                "cash" => "cash",
                _ => "transfer",
            };
            let v = json!({
                "party": b.party.to_string(),
                "invoice": b.id.to_string(),
                "unit": self.unit(b.cur)?.id.to_string(),
                "amount_minor": self.minor(c.amount, b.cur).to_string(),
                "method": method,
                "date": day(&c.payment_date).unwrap_or_else(|| self.last_day()),
                "reference": c.reference.as_deref().map(|r| cut(r, 120)),
                "cheque_due_date": day(&c.check_due_date),
                "note": c.notes.as_deref().map(|n| cut(n, 300)),
                "nonce": format!("zhmeryar:{}", c.id),
            });
            st::create(self.ctx, "portal", "claim", &st::rec(v), &[]).await?;
        }
        Ok(())
    }

    async fn items(&mut self) -> Result<()> {
        let mut taken = self.codes_of("stock", "item").await?;
        let moved: HashSet<i64> = (self.shop.movements.iter().map(|m| m.product_id))
            .chain(self.shop.levels.keys().map(|k| k.0))
            .collect();
        for p in self.shop.products.clone() {
            let cur = self.cur(p.currency.as_deref());
            let (unit, word) = uom(&p.unit);
            let zero = Decimal::ZERO;
            let mut r = json!({
                "code": Self::free(&mut taken, &cut(&p.sku, 56)),
                "name": cut(&p.name, 200),
                "kind": "goods",
                "uom": unit,
                "sale_price_minor": self.minor(p.sale_price.max(zero), cur).to_string(),
                "cost_minor": self.in_base(p.cost_price.max(zero), cur, None).to_string(),
                "track_stock": p.track_stock || moved.contains(&p.id),
                "active": p.is_active,
                "reorder_level": p.reorder_level.max(zero).round_dp(3).to_string(),
                "tax_rate": p.tax_rate.clamp(zero, Decimal::ONE_HUNDRED).to_string(),
            });
            if cur == Cur::Usd {
                r["price_unit"] = json!("USD");
            }
            if let Some(w) = word {
                r["unit_label"] = json!(cut(w, 40));
            }
            if let Some(d) = &p.description {
                r["description"] = json!(d);
            }
            let i = st::create(self.ctx, "stock", "item", &st::rec(r), &["cost_minor"]).await?;
            self.products.insert(p.id, st::id_of(&i)?);
            self.step();
        }
        Ok(())
    }

    /// A chart account of its own, under the first group of its type.
    async fn chart_line(&mut self, name: &str, kind: &str) -> Result<Uuid> {
        let digit = match kind {
            "asset" => 1,
            "liability" => 2,
            "equity" => 3,
            "income" => 4,
            _ => 5,
        };
        let code = (1..)
            .map(|n| format!("{digit}9{n:02}"))
            .find(|c| !self.codes.contains(c))
            .unwrap_or_default();
        self.codes.insert(code.clone());
        let f = json!({ "type": kind, "is_group": true });
        let parent = (st::list(self.ctx, "ledger", "account", Some(f), &["code"], 1).await?)
            .first()
            .and_then(|r| st::id_of(r).ok());
        let r = st::rec(json!({
            "code": code, "name": cut(name, 200), "type": kind, "parent": parent,
            "is_group": false, "active": true,
        }));
        st::id_of(&st::create(self.ctx, "ledger", "account", &r, &[]).await?)
    }

    async fn accounts(&mut self) -> Result<()> {
        let ctx = self.ctx;
        let used: HashSet<i64> = (self.shop.payments.iter().map(|p| p.account_id))
            .chain(self.shop.expenses.iter().map(|e| e.account_id))
            .collect();
        // the empty box that setup made takes the name and money of the shop's own box
        let mut spare = None;
        for b in st::list_all(ctx, "money", "cash_account", None, &["code"]).await? {
            let Some(line) = st::uuid_of(&b, "account") else {
                continue;
            };
            let f = json!({ "account": line.to_string() });
            if st::str_of(&b, "kind") == Some("cash")
                && st::uuid_of(&b, "unit") == Some(self.base.id)
                && st::list(ctx, "ledger", "journal_line", Some(f), &[], 1)
                    .await?
                    .is_empty()
            {
                spare = Some((st::id_of(&b)?, line));
                break;
            }
        }
        for a in self.shop.accounts.clone() {
            let cur = self.cur(a.currency.as_deref());
            let unit = self.unit(cur)?.id;
            let name = cut(&a.name, 200);
            let cash = ["صندوق", "نقد", "تنخواه"]
                .iter()
                .any(|w| a.name.contains(w))
                || a.name.to_lowercase().contains("cash");
            let asset = a.r#type == "asset";
            let ids = if asset && cash && cur == Cur::Local && spare.is_some() {
                let (id, line) = spare.take().ok_or_else(Error::internal)?;
                let v = json!({ "id": id, "name": name });
                sarbast_money::cash_accounts::save(ctx, &v).await?;
                (Some(id), line)
            } else if asset {
                let kind = if cash { "cash" } else { "bank" };
                let v = json!({ "name": name, "kind": kind, "unit_id": unit });
                let made = sarbast_money::cash_accounts::save(ctx, &v).await?;
                let id = (made["id"].as_str().and_then(|s| s.parse().ok()))
                    .ok_or_else(Error::internal)?;
                let r = st::get(ctx, "money", "cash_account", id).await?;
                (
                    Some(id),
                    st::uuid_of(&r, "account").ok_or_else(Error::internal)?,
                )
            } else {
                let kind = if a.r#type == "revenue" {
                    "income"
                } else {
                    &a.r#type
                };
                let line = self.chart_line(&name, kind).await?;
                let mut cash = None;
                if used.contains(&a.id) {
                    let r = st::rec(json!({
                        "code": format!("Z{}", a.code), "name": name, "kind": "bank",
                        "unit": unit, "account": line, "active": true,
                    }));
                    let r = st::create(ctx, "money", "cash_account", &r, &[]).await?;
                    cash = Some(st::id_of(&r)?);
                    self.note("money_through_other_account", &a.name);
                }
                (cash, line)
            };
            self.accounts.insert(a.id, ids);
        }
        self.opening().await
    }

    /// What each account held before the first document: the balance Zhmeryar shows now, less
    /// everything its documents did to it.
    async fn opening(&mut self) -> Result<()> {
        let moves = self.shop.account_moves();
        let Some((first, _)) = self.shop.span().or_else(|| {
            let d = day(&self.shop.company.created_at);
            Some((d.clone(), d))
        }) else {
            return Ok(());
        };
        let mut lines = Vec::new();
        let mut sums: BTreeMap<Cur, (i128, i128)> = BTreeMap::new();
        for a in self.shop.accounts.clone() {
            let open = a.balance - moves.get(&a.id).copied().unwrap_or_default();
            let cur = self.cur(a.currency.as_deref());
            let sign = if debit_grows(&a.r#type) { 1 } else { -1 };
            let (v, b) = (
                sign * self.minor(open, cur),
                sign * self.in_base(open, cur, None),
            );
            if v == 0 {
                continue;
            }
            self.note("opening", format!("{}: {}", a.name, open.normalize()));
            let line = self.accounts[&a.id].1;
            let code = &self.unit(cur)?.code;
            lines.push(Self::side(AccountRef::Id(line), code, v).with_base(b.abs()));
            let s = sums.entry(cur).or_default();
            s.0 += v;
            s.1 += b;
        }
        for (cur, (v, b)) in sums {
            let code = &self.unit(cur)?.code;
            let capital = || AccountRef::key(keys::OPENING_BALANCE);
            if v != 0 {
                lines.push(Self::side(capital(), code, -v).with_base(b.abs()));
            }
        }
        let memo = format!("{} · opening", self.shop.company.name);
        self.entry(&first, memo, "opening", "opening".into(), lines)
            .await
    }

    // ---- goods ---------------------------------------------------------------------------

    async fn goods(&mut self) -> Result<()> {
        let lines: HashSet<i64> = (self.shop.items.values().flatten().map(|i| i.id)).collect();
        let by_line: HashMap<i64, &Movement> = (self.shop.movements.iter())
            .filter_map(|m| Some((m.invoice_item_id.filter(|i| lines.contains(i))?, *m)))
            .collect();
        // an adjustment stores the counted quantity, so what it changed depends on what was there
        // when it was typed
        let mut level: HashMap<(i64, i64), Decimal> = HashMap::new();
        let mut events: Vec<(String, u8, i64, Goods)> = Vec::new();
        let mut typed = self.shop.movements.clone();
        typed.sort_by_key(|m| m.id);
        for m in typed {
            let l = level.entry((m.product_id, m.warehouse_id)).or_default();
            let delta = match m.r#type.as_str() {
                "out" => -m.quantity,
                "adjustment" => m.quantity - *l,
                _ => m.quantity,
            };
            *l += delta;
            if !m.invoice_item_id.is_some_and(|i| lines.contains(&i)) {
                let class = if delta > Decimal::ZERO { 0 } else { 1 };
                events.push((day(&m.movement_date), class, m.id, Goods::Hand(m, delta)));
            }
        }
        for i in &self.shop.invoices {
            events.push((
                day(&i.issue_date),
                u8::from(i.is_sale()),
                i.id,
                Goods::Invoice(i),
            ));
        }
        events.sort_by(|a, b| (&a.0, a.1, a.2).cmp(&(&b.0, b.1, b.2)));
        let mut taken = self.used_numbers().await?;
        for (date, _, _, e) in events {
            match e {
                Goods::Invoice(i) => {
                    let mut number = cut(&i.invoice_number, 54);
                    let mut n = 1;
                    while !taken.insert((i.is_sale(), number.clone())) {
                        n += 1;
                        number = format!("{}-{n}", cut(&i.invoice_number, 54));
                    }
                    if n > 1 {
                        self.note("renumbered", format!("{} > {number}", i.invoice_number));
                    }
                    Box::pin(self.invoice(i, number, &date, &by_line)).await?;
                }
                Goods::Hand(m, delta) => {
                    let why = if m.r#type == "in" {
                        keys::OPENING_BALANCE
                    } else {
                        keys::STOCK_ADJUSTMENT
                    };
                    let cost = m
                        .unit_cost
                        .map(|c| self.in_base(c, self.cur(m.currency.as_deref()), m.exchange_rate));
                    let memo = [Some(m.movement_number.as_str()), m.notes.as_deref()];
                    let memo = memo.into_iter().flatten().collect::<Vec<_>>().join(" · ");
                    let at = (m.product_id, m.warehouse_id);
                    self.shift(at, delta, cost, &date, &m.movement_number, memo, why)
                        .await?;
                }
            }
            self.step();
        }
        Ok(())
    }

    /// `(sale, number)` of the invoices the company already has, read once for the whole file.
    async fn used_numbers(&self) -> Result<HashSet<(bool, String)>> {
        let t = sarbast_posting::sql::table(self.ctx, "trade", "invoice")?;
        let q = format!(
            "select kind = 'sale', number from {t} \
             where kind in ('sale', 'purchase') and number is not null"
        );
        let mut tx = sarbast_posting::sql::read_tx(self.ctx).await?;
        let rows: Vec<(bool, String)> = sqlx::query_as(sqlx::AssertSqlSafe(q))
            .fetch_all(tx.conn())
            .await?;
        tx.commit().await?;
        Ok(rows.into_iter().collect())
    }

    /// Nothing written here is analyzed before the whole run commits, so a plan the database
    /// cached while a table was still empty (read all of it) would be reused for every later row:
    /// each posting then takes longer than the one before.
    async fn plan_each_statement(&self) -> Result<()> {
        let mut tx = sarbast_posting::sql::read_tx(self.ctx).await?;
        // `local`: ends with the run's transaction
        sqlx::query("set local plan_cache_mode = force_custom_plan")
            .execute(tx.conn())
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Goods in or out by hand, without the entry. Answers what they are worth, negative going out.
    async fn put(
        &mut self,
        at: (i64, i64),
        delta: Decimal,
        cost: Option<i128>,
        date: &str,
        doc: &str,
    ) -> Result<i128> {
        let (Some(item), Some(w)) = (self.products.get(&at.0), self.warehouses.get(&at.1)) else {
            self.note("lost_product", doc);
            return Ok(0);
        };
        if delta.is_zero() {
            return Ok(0);
        }
        let cost = match cost {
            Some(c) => c,
            None => st::minor_of(
                &st::get(self.ctx, "stock", "item", *item).await?,
                "cost_minor",
            ),
        };
        let source = format!("{}:{doc}:{}:{}", self.id, at.0, at.1);
        let m = Move {
            date,
            item: *item,
            qty: delta.abs(),
            unit_cost_minor: cost.max(0),
            source_kind: SOURCE,
            source_id: &source,
            doc_no: doc,
            warehouse: Some(*w),
        };
        Ok(if delta > Decimal::ZERO {
            Box::pin(moves::receive(self.ctx, &m)).await?.value_minor
        } else {
            -Box::pin(moves::issue(self.ctx, &m)).await?.value_minor
        })
    }

    /// [`Run::put`] with the entry that explains the value.
    #[allow(clippy::too_many_arguments)]
    async fn shift(
        &mut self,
        at: (i64, i64),
        delta: Decimal,
        cost: Option<i128>,
        date: &str,
        doc: &str,
        memo: String,
        why: &str,
    ) -> Result<()> {
        let value = self.put(at, delta, cost, date, doc).await?;
        if value == 0 {
            return Ok(());
        }
        let base = &self.base.code;
        let lines = vec![
            Self::side(AccountRef::key(keys::INVENTORY), base, value),
            Self::side(AccountRef::key(why), base, -value),
        ];
        let source = format!("move:{doc}:{}:{}", at.0, at.1);
        self.entry(date, memo, "stock", source, lines).await
    }

    async fn invoice(
        &mut self,
        i: &Invoice,
        number: String,
        date: &str,
        by_line: &HashMap<i64, &Movement>,
    ) -> Result<()> {
        let cur = self.cur(i.currency.as_deref());
        let party = match i.customer_id.and_then(|c| self.parties.get(&c)) {
            Some(p) => *p,
            None => invoice::walk_in(self.ctx).await?,
        };
        let state = match i.status.as_str() {
            "draft" => "draft",
            "cancelled" => "void",
            _ => "posted",
        };
        let total = self.minor(i.total, cur);
        let rows = self.shop.items.get(&i.id).cloned().unwrap_or_default();
        let mut lines: Vec<ReadyLine> = Vec::new();
        for l in &rows {
            lines.push(self.invoice_line(l, cur, by_line.get(&l.id).copied()));
        }
        if lines.is_empty() {
            self.note("no_lines", &number);
            lines.push(ReadyLine {
                item: None,
                name: number.clone(),
                moved: false,
                qty: Decimal::ONE,
                price: 0,
                discount: 0,
                total: 0,
                tax: 0,
                tax_rate: Decimal::ZERO,
                warehouse: None,
                doc: None,
            });
        }
        // Zhmeryar rounds the lines and the head apart: the head is what the customer owes
        let gap = total - lines.iter().map(|l| l.total + l.tax).sum::<i128>();
        if gap != 0
            && let Some(l) = lines.iter_mut().max_by_key(|l| l.total)
        {
            l.total += gap;
            let whole = round(l.qty * Decimal::from(l.price));
            l.price = if l.discount == 0 && rows.is_empty() {
                l.total
            } else {
                l.price
            };
            l.discount = (whole - l.total).max(0);
        }
        if total < 0 || lines.iter().any(|l| l.total < 0 || l.tax < 0) {
            self.note("negative", &number);
            for l in &mut lines {
                (l.total, l.tax) = (l.total.max(0), l.tax.max(0));
            }
        }
        let mut doc = None;
        if cur == Cur::Usd {
            let rate = self.rate_of(i.exchange_rate);
            let to = |v: i128| {
                let whole = Decimal::from(v) / Decimal::from(10u64.pow(self.unit_scale(cur)));
                self.minor(whole * rate, Cur::Local)
            };
            doc = Some((
                self.unit(cur)?.id,
                DocRate {
                    doc_unit: self.unit(cur)?.code.clone(),
                    rate: (rate * self.factor).normalize().to_string(),
                    source: "manual".into(),
                    date: Some(date.to_string()),
                    at: None,
                },
                lines.iter().map(|l| l.discount).sum(),
                lines.iter().map(|l| l.tax).sum(),
            ));
            for l in &mut lines {
                l.doc = Some((l.price, l.discount, l.total));
                (l.price, l.discount) = (to(l.price), to(l.discount));
                (l.total, l.tax) = (to(l.total), to(l.tax));
            }
        }
        let owed: i128 = if doc.is_some() {
            total.max(0)
        } else {
            lines.iter().map(|l| l.total + l.tax).sum()
        };
        // goods given or taken free of charge need their stock move, not an entry of zero
        let id = invoice::take_over(
            self.ctx,
            Ready {
                kind: if i.is_sale() { "sale" } else { "purchase" },
                number,
                party,
                date: date.to_string(),
                due_date: i.due_date.as_deref().map(day).filter(|d| !d.is_empty()),
                notes: i.notes.clone(),
                state,
                warehouse: None,
                lines,
                doc,
            },
        );
        let id = Box::pin(id).await?;
        let b = Booked {
            id,
            party,
            sale: i.is_sale(),
            cur,
            void: state != "posted",
            open: if state == "posted" { owed } else { 0 },
            left: i.total,
        };
        self.invoices.insert(i.id, b);
        Ok(())
    }

    fn unit_scale(&self, c: Cur) -> u32 {
        self.unit(c).map_or(0, |u| u.scale)
    }

    fn invoice_line(&self, l: &Item, cur: Cur, m: Option<&Movement>) -> ReadyLine {
        let tax = self.minor(l.tax_amount, cur);
        let total = self.minor(l.total, cur) - tax;
        let warehouse = m.map(|m| m.warehouse_id).or(l.warehouse_id);
        let whole = l.quantity > Decimal::ZERO;
        let (qty, price) = if whole {
            (l.quantity.round_dp(3), self.minor(l.unit_price, cur).max(0))
        } else {
            (Decimal::ONE, total.max(0))
        };
        let full = if whole {
            self.minor(l.quantity * l.unit_price, cur)
        } else {
            price
        };
        ReadyLine {
            item: l.product_id.and_then(|p| self.products.get(&p)).copied(),
            name: l.description.clone(),
            moved: m.is_some() && whole,
            qty,
            price,
            discount: (full - total).max(0),
            total,
            tax,
            tax_rate: l.tax_rate.clamp(Decimal::ZERO, Decimal::ONE_HUNDRED),
            warehouse: warehouse.and_then(|w| self.warehouses.get(&w)).copied(),
            doc: None,
        }
    }

    /// Bring the stock to what Zhmeryar shows today where its history does not explain it (it
    /// deletes the movements of an edited invoice).
    async fn levels(&mut self) -> Result<()> {
        let have = self.stock_now().await?;
        let mut keys: Vec<(i64, i64)> = self.shop.levels.keys().copied().collect();
        keys.extend(have.keys().filter(|k| !self.shop.levels.contains_key(k)));
        let off: Vec<((i64, i64), Decimal)> = (keys.into_iter())
            .map(|k| {
                let want = self.shop.levels.get(&k).copied().unwrap_or_default();
                (k, want - have.get(&k).copied().unwrap_or_default())
            })
            .filter(|(_, delta)| !delta.is_zero())
            .collect();
        (self.progress.total).fetch_add(off.len() as u32, Ordering::Relaxed);
        let names: HashMap<i64, String> = (self.shop.products.iter())
            .map(|p| (p.id, p.name.clone()))
            .collect();
        let last = self.last_day();
        let (mut found, mut lost) = (0i128, 0i128);
        for (k, delta) in off {
            let name = (names.get(&k.0)).map_or_else(|| k.0.to_string(), Clone::clone);
            self.note("stock_corrected", format!("{name}: {}", delta.normalize()));
            let value = self.put(k, delta, None, &last, STOCK_DOC).await?;
            if value > 0 {
                found += value;
            } else {
                lost -= value;
            }
            self.step();
        }
        // one entry for all of them: each entry takes a number, and a number costs more the more
        // of them one transaction has taken
        let base = &self.base.code;
        let mut lines = Vec::new();
        for value in [found, -lost].into_iter().filter(|v| *v != 0) {
            lines.push(Self::side(AccountRef::key(keys::INVENTORY), base, value));
            lines.push(Self::side(
                AccountRef::key(keys::STOCK_ADJUSTMENT),
                base,
                -value,
            ));
        }
        self.entry(&last, STOCK_DOC.into(), "stock", "levels".into(), lines)
            .await
    }

    /// Stock on hand of the imported items, by Zhmeryar's own ids.
    async fn stock_now(&self) -> Result<HashMap<(i64, i64), Decimal>> {
        let t = sarbast_posting::sql::table(self.ctx, "stock", "stock_move")?;
        let q = format!(
            "select item, warehouse, \
             sum(case when direction = 'in' then qty else -qty end)::text \
             from {t} where archived_at is null and state = 'posted' group by item, warehouse"
        );
        let mut tx = sarbast_posting::sql::read_tx(self.ctx).await?;
        let rows: Vec<(Uuid, Uuid, String)> = sqlx::query_as(sqlx::AssertSqlSafe(q))
            .fetch_all(tx.conn())
            .await?;
        tx.commit().await?;
        let item: HashMap<Uuid, i64> = self.products.iter().map(|(k, v)| (*v, *k)).collect();
        let place: HashMap<Uuid, i64> = self.warehouses.iter().map(|(k, v)| (*v, *k)).collect();
        Ok(rows
            .into_iter()
            .filter_map(|(i, w, q)| {
                let q: Decimal = q.parse().ok()?;
                (!q.is_zero()).then_some(((*item.get(&i)?, *place.get(&w)?), q))
            })
            .collect())
    }

    // ---- money ---------------------------------------------------------------------------

    async fn money(&mut self) -> Result<()> {
        let mut events: Vec<(String, u8, i64, Money)> = Vec::new();
        for p in &self.shop.payments {
            events.push((day(&p.payment_date), 0, p.id, Money::Payment(p)));
        }
        for e in &self.shop.expenses {
            events.push((day(&e.expense_date), 1, e.id, Money::Expense(e)));
        }
        for j in &self.shop.journals {
            events.push((day(&j.entry_date), 2, j.id, Money::Journal(j)));
        }
        events.sort_by(|a, b| (&a.0, a.1, a.2).cmp(&(&b.0, b.1, b.2)));
        for (date, _, _, e) in events {
            match e {
                Money::Payment(p) => Box::pin(self.payment(p, &date)).await?,
                Money::Expense(e) => Box::pin(self.expense(e, &date)).await?,
                Money::Journal(j) => Box::pin(self.journal(j, &date)).await?,
            }
            self.step();
        }
        Ok(())
    }

    /// Who a payment without an invoice stands for: Zhmeryar never asked.
    async fn unknown_party(&mut self) -> Result<Uuid> {
        if let Some(u) = self.unknown {
            return Ok(u);
        }
        let mut taken = self.codes_of("party", "party").await?;
        let mut r = st::rec(json!({
            "code": Self::free(&mut taken, "ZH-UNKNOWN"),
            "name": self.unknown_name,
            "kind": "both",
            "active": true,
        }));
        for (k, v) in sarbast_party::search::norm_fields(&self.unknown_name, &[]) {
            r.insert(k.into(), v);
        }
        let norm = sarbast_party::search::NORM_ENGINE;
        let id = st::id_of(&st::create(self.ctx, "party", "party", &r, norm).await?)?;
        self.unknown = Some(id);
        Ok(id)
    }

    async fn payment(&mut self, p: &Payment, date: &str) -> Result<()> {
        let ctx = self.ctx;
        let cur = self.cur(p.currency.as_deref());
        let amount = self.minor(p.amount, cur);
        let Some((Some(account), _)) = self.accounts.get(&p.account_id).copied() else {
            self.note("skipped_payment", &p.payment_number);
            return Ok(());
        };
        if amount <= 0 {
            self.note("skipped_payment", &p.payment_number);
            return Ok(());
        }
        let on = p.invoice_id.and_then(|i| self.invoices.get(&i));
        let void = on.is_some_and(|b| b.void);
        let left = on.map_or(Decimal::ZERO, |b| b.left);
        let on = on.map(|b| (b.id, b.party, b.sale, b.cur, b.open));
        let exact = self.shop.settled(p);
        // rounding every payment on its own would leave a paid invoice a toman short or over: a
        // payment closes what stands between the two rounded remainders
        let settled = on.map(|(_, _, sale, owed, open)| {
            let rest = left - exact;
            if sale == p.is_receipt() && open > 0 && rest >= Decimal::new(-1, 2) {
                open - self.minor(rest.max(Decimal::ZERO), owed)
            } else {
                self.minor(exact, owed).max(0)
            }
        });
        let party = match on {
            Some(b) => b.1,
            None => {
                self.note("unknown_payer", &p.payment_number);
                self.unknown_party().await?
            }
        };
        let method = match p.method.as_str() {
            "check" => "cheque",
            "card" => "card",
            "bank_transfer" => "transfer",
            _ => "cash",
        };
        let mut v = json!({
            "kind": if p.is_receipt() { "receipt" } else { "payment" },
            "number": p.payment_number,
            "party_id": party,
            "account_id": account,
            "amount_minor": amount.to_string(),
            "method": method,
            "date": date,
            "reference": p.reference.as_deref().map(|r| cut(r, 60)),
            "memo": p.notes.as_deref().map(|n| cut(n, 300)),
        });
        if method == "cheque"
            && let Some(d) = p
                .check_due_date
                .as_deref()
                .map(day)
                .filter(|d| !d.is_empty())
        {
            v["cheque_due_date"] = json!(d);
        }
        if cur == Cur::Usd {
            v["base_minor"] = json!(self.in_base(p.amount, cur, p.exchange_rate).to_string());
        }
        let mut linked = None;
        if let (Some((id, _, sale, owed, open)), Some(s)) = (on, settled) {
            if owed != cur {
                v["settle_unit"] = json!(self.unit(owed)?.code);
                v["settle_minor"] = json!(s.to_string());
                if owed == Cur::Local {
                    v["base_minor"] = json!(s.to_string());
                }
            }
            if sale == p.is_receipt() && s > 0 && s <= open {
                v["invoice_id"] = json!(id);
                if owed == cur {
                    v["amount_minor"] = json!(s.to_string());
                }
                linked = p.invoice_id.map(|i| (i, s));
            } else if void && !p.bounced() {
                let what = format!("{} · {}", p.payment_number, p.amount.normalize());
                self.note("void_invoice_payment", what);
            } else {
                self.note("payment_beside_invoice", &p.payment_number);
            }
        }
        let done = Box::pin(sarbast_money::payments::save_in_open_unit(ctx, &v)).await?;
        let id: Uuid =
            (done["id"].as_str().and_then(|s| s.parse().ok())).ok_or_else(Error::internal)?;
        if let Some((i, s)) = linked
            && !p.bounced()
            && let Some(b) = self.invoices.get_mut(&i)
        {
            b.open -= s;
            b.left -= exact;
        }
        if let Some(state) = p.cheque()
            && state != "pending"
        {
            let due = p.check_due_date.as_deref().map(day).unwrap_or_default();
            let when = if due.as_str() > date {
                due
            } else {
                date.to_string()
            };
            self.cheque(id, state == "bounced", p.is_receipt(), &when)
                .await?;
        }
        Ok(())
    }

    async fn cheque(&self, payment: Uuid, bounced: bool, received: bool, when: &str) -> Result<()> {
        let ctx = self.ctx;
        let f = json!({ "payment": payment.to_string() });
        let Some(c) = st::find_one(ctx, "money", "cheque", f).await? else {
            return Ok(());
        };
        let id = st::id_of(&c)?;
        if bounced {
            // the day is the one of the cheque, not today
            Box::pin(sarbast_money::payments::void_payment(
                ctx, payment, when, None,
            ))
            .await?;
            let model = &sarbast_money::common::CHEQUE;
            let bounced = |_: &_| st::rec(json!({ "status": "bounced" }));
            sarbast_posting::records::modify(ctx, model, id, bounced).await?;
            return Ok(());
        }
        let steps: &[&str] = if received {
            &["deposited", "cleared"]
        } else {
            &["paid"]
        };
        for s in steps {
            let v = json!({ "id": id, "status": s, "date": when });
            Box::pin(sarbast_money::cheques::set_status(ctx, &v)).await?;
        }
        Ok(())
    }

    async fn expense(&mut self, e: &Expense, date: &str) -> Result<()> {
        let cur = self.cur(e.currency.as_deref());
        let amount = self.minor(e.amount, cur);
        let account = self.accounts.get(&e.account_id).and_then(|a| a.0);
        let (Some(account), true) = (account, amount > 0) else {
            self.note("skipped_expense", &e.expense_number);
            return Ok(());
        };
        let head = match e.category_id {
            Some(c) => self.category(c).await?,
            None => None,
        };
        let reason = if e.description.is_empty() {
            &e.expense_number
        } else {
            &e.description
        };
        let note = [Some(e.expense_number.as_str()), e.notes.as_deref()];
        let note = note.into_iter().flatten().collect::<Vec<_>>().join(" · ");
        let mut v = json!({
            "kind": "expense",
            "reason": cut(reason, 300),
            "account_id": account,
            "amount_minor": amount.to_string(),
            "date": date,
            "note": cut(&note, 300),
        });
        if let Some(h) = head {
            v["ledger_account_id"] = json!(h);
        }
        if cur == Cur::Usd {
            v["base_minor"] = json!(self.in_base(e.amount, cur, e.exchange_rate).to_string());
        }
        Box::pin(sarbast_money::expense::save(self.ctx, &v)).await?;
        Ok(())
    }

    /// The expense account of a category, made on first use.
    async fn category(&mut self, id: i64) -> Result<Option<Uuid>> {
        if let Some(a) = self.categories.get(&id) {
            return Ok(Some(*a));
        }
        let Some(c) = self.shop.categories.iter().find(|c| c.id == id) else {
            return Ok(None);
        };
        let f = json!({ "type": "expense", "name": c.name, "is_group": false });
        let a = match st::find_one(self.ctx, "ledger", "account", f).await? {
            Some(r) => st::id_of(&r)?,
            None => self.chart_line(&c.name, "expense").await?,
        };
        self.categories.insert(id, a);
        Ok(Some(a))
    }

    async fn journal(&mut self, j: &Journal, date: &str) -> Result<()> {
        let title = [Some(j.entry_number.as_str()), j.description.as_deref()];
        let title = title.into_iter().flatten().collect::<Vec<_>>().join(" · ");
        if j.status != "posted" {
            let key = if j.status == "draft" {
                "journal_draft"
            } else {
                "journal_cancelled"
            };
            self.note(key, format!("{date} · {title}"));
            return Ok(());
        }
        let mut lines: Vec<LineDraft> = Vec::new();
        // unit -> (net amount, net base value)
        let mut nets: BTreeMap<Cur, (i128, i128)> = BTreeMap::new();
        for l in self.shop.lines.get(&j.id).cloned().unwrap_or_default() {
            let cur = self.cur(l.currency.as_deref());
            let sign = if l.r#type == "debit" { 1 } else { -1 };
            let v = sign * self.minor(l.amount, cur);
            let b = sign * self.in_base(l.amount, cur, j.exchange_rate);
            if v == 0 {
                continue;
            }
            let code = &self.unit(cur)?.code;
            let mut line = match (l.customer_id, l.account_id) {
                (Some(c), _) if self.parties.contains_key(&c) => {
                    Self::side(AccountRef::key(keys::AR), code, v).party(self.parties[&c])
                }
                (_, Some(a)) if self.accounts.contains_key(&a) => {
                    Self::side(AccountRef::Id(self.accounts[&a].1), code, v)
                }
                _ => {
                    let side = Self::side(AccountRef::key(keys::OPENING_BALANCE), code, v);
                    self.note("journal_lost_side", &j.entry_number);
                    side
                }
            };
            line = line.with_base(b.abs());
            if let Some(d) = &l.description {
                line = line.memo(&cut(d, 300));
            }
            lines.push(line);
            let n = nets.entry(cur).or_default();
            n.0 += v;
            n.1 += b;
        }
        let base = self.base.code.clone();
        let mut left = nets.get(&Cur::Local).map_or(0, |n| n.1);
        if let Some((v, b)) = nets.get(&Cur::Usd).copied() {
            if v != 0 {
                // two currencies in one entry meet in the clearing account
                sarbast_money::exchange::fx_clearing(self.ctx).await?;
                let clear = || AccountRef::key(keys::FX_CLEARING);
                let code = &self.unit(Cur::Usd)?.code;
                lines.push(Self::side(clear(), code, -v).with_base(b.abs()));
                if b != 0 {
                    lines.push(Self::side(clear(), &base, b));
                }
            }
            left += b;
        }
        if left != 0 {
            lines.push(Self::side(AccountRef::key(keys::ROUNDING), &base, -left));
        }
        self.entry(date, title, "journal", format!("journal:{}", j.id), lines)
            .await
    }

    // ---- proof ---------------------------------------------------------------------------

    async fn report(&mut self) -> Result<Value> {
        let customers = self.compare_customers().await?;
        let stock = self.compare_stock().await?;
        let accounts = self.compare_accounts().await?;
        let trial = self.trial().await?;
        let bad = |v: &Value| v["different"].as_u64().unwrap_or(0);
        let differences = bad(&customers)
            + bad(&stock)
            + bad(&accounts)
            + u64::from(trial["balanced"] != json!(true));
        let notes: serde_json::Map<String, Value> = (self.notes.iter())
            .map(|(k, (n, s))| (k.to_string(), json!({ "count": n, "samples": s })))
            .collect();
        Ok(json!({
            "shop": self.shop.preview(),
            "unit": self.base.code,
            "differences": differences,
            "customers": customers,
            "stock": stock,
            "accounts": accounts,
            "trial": trial,
            "notes": notes,
            "staff": self.shop.staff,
        }))
    }

    /// Sums of `debit - credit` per `key` column and unit, over counted entries.
    async fn sums(&self, key: &str, only_parties: bool) -> Result<HashMap<(Uuid, Uuid), i128>> {
        let t = |m: &str| sarbast_posting::sql::table(self.ctx, "ledger", m);
        let only = if only_parties {
            "and a.system_key in ('ar', 'ap')"
        } else {
            ""
        };
        let q = format!(
            "select l.{key}, l.unit, sum(l.debit_minor - l.credit_minor)::text \
             from {jl} l join {je} e on e.id = l.entry join {a} a on a.id = l.account \
             where l.{key} is not null and l.archived_at is null and e.archived_at is null \
             and e.state in {states} {only} group by l.{key}, l.unit",
            jl = t("journal_line")?,
            je = t("journal_entry")?,
            a = t("account")?,
            states = sarbast_posting::sql::COUNTED_STATES,
        );
        let mut tx = sarbast_posting::sql::read_tx(self.ctx).await?;
        let rows: Vec<(Uuid, Uuid, String)> = sqlx::query_as(sqlx::AssertSqlSafe(q))
            .fetch_all(tx.conn())
            .await?;
        tx.commit().await?;
        Ok(rows
            .into_iter()
            .map(|(k, u, n)| ((k, u), n.parse().unwrap_or(0)))
            .collect())
    }

    /// `rows`: (name, unit, Zhmeryar's figure, the part it never showed, Sarbast's figure, how many
    /// roundings lie between them).
    fn compare(rows: Vec<(String, String, i128, i128, i128, i128)>) -> Value {
        let (mut same, mut out) = (0u64, Vec::new());
        let (mut different, mut rounded) = (0u64, 0u64);
        for (name, unit, theirs, extra, ours, slack) in rows {
            let gap = (ours - theirs - extra).abs();
            let state = if gap == 0 {
                same += 1;
                "same"
            } else if gap <= slack {
                rounded += 1;
                "rounded"
            } else {
                different += 1;
                "different"
            };
            if gap != 0 || extra != 0 {
                out.push(json!({
                    "name": name, "unit": unit, "state": state,
                    "zhmeryar_minor": theirs.to_string(), "purchases_minor": extra.to_string(),
                    "sarbast_minor": ours.to_string(),
                }));
            }
        }
        // the ones to look at come first, and a long list is cut
        out.sort_by_key(|r| (r["state"] != "different", r["state"] != "rounded"));
        out.truncate(500);
        json!({ "same": same, "rounded": rounded, "different": different, "rows": out })
    }

    async fn compare_customers(&mut self) -> Result<Value> {
        let ours = self.sums("party", true).await?;
        let theirs = self.shop.balances();
        // an export carries the balances Zhmeryar showed that day: they must be ours too
        if let Some(t) = self.shop.totals.and_then(|t| t["customers"].as_object()) {
            for c in self.shop.customers.clone() {
                for cur in [Cur::Local, Cur::Usd] {
                    let said = &t
                        .get(&c.id.to_string())
                        .map_or(&Value::Null, |v| &v[cur.key()]);
                    let said: Decimal =
                        (said.as_str().and_then(|s| s.parse().ok())).unwrap_or_default();
                    let got = theirs.get(&(c.id, cur)).map_or(Decimal::ZERO, |b| b.0);
                    if (said - got).abs() > Decimal::new(1, 2) {
                        self.note("zhmeryar_disagrees", &c.name);
                    }
                }
            }
        }
        let mut docs: HashMap<i64, i128> = HashMap::new();
        for i in &self.shop.invoices {
            if let Some(c) = i.customer_id {
                *docs.entry(c).or_default() += 2;
            }
        }
        for l in self.shop.lines.values().flatten() {
            if let Some(c) = l.customer_id {
                *docs.entry(c).or_default() += 1;
            }
        }
        let mut rows = Vec::new();
        for c in &self.shop.customers {
            for cur in [Cur::Local, Cur::Usd] {
                let Ok(u) = self.unit(cur) else { continue };
                let ours = ours.get(&(self.parties[&c.id], u.id)).copied().unwrap_or(0);
                let (owed, due) = theirs.get(&(c.id, cur)).copied().unwrap_or_default();
                if ours == 0 && owed.is_zero() && due.is_zero() {
                    if cur == Cur::Local {
                        rows.push((c.name.clone(), u.code.clone(), 0, 0, 0, 0));
                    }
                    continue;
                }
                rows.push((
                    c.name.clone(),
                    u.code.clone(),
                    self.minor(owed, cur),
                    -self.minor(due, cur),
                    ours,
                    1 + docs.get(&c.id).copied().unwrap_or(0),
                ));
            }
        }
        Ok(Self::compare(rows))
    }

    async fn compare_stock(&self) -> Result<Value> {
        let have = self.stock_now().await?;
        let mut keys: HashSet<(i64, i64)> = self.shop.levels.keys().copied().collect();
        keys.extend(have.keys());
        let name = |k: &(i64, i64)| {
            let p = self
                .shop
                .products
                .iter()
                .find(|p| p.id == k.0)
                .map(|p| &p.name);
            let w = self
                .shop
                .warehouses
                .iter()
                .find(|w| w.id == k.1)
                .map(|w| &w.name);
            format!("{} · {}", p.map_or("?", |s| s), w.map_or("?", |s| s))
        };
        let milli =
            |v: Option<&Decimal>| round(v.copied().unwrap_or_default() * Decimal::ONE_THOUSAND);
        let mut keys: Vec<_> = keys.into_iter().collect();
        keys.sort_unstable();
        let rows = keys.iter().map(|k| {
            let (theirs, ours) = (milli(self.shop.levels.get(k)), milli(have.get(k)));
            (
                if theirs == ours {
                    String::new()
                } else {
                    name(k)
                },
                "qty/1000".into(),
                theirs,
                0,
                ours,
                0,
            )
        });
        Ok(Self::compare(rows.collect()))
    }

    async fn compare_accounts(&self) -> Result<Value> {
        let sums = self.sums("account", false).await?;
        let mut rows = Vec::new();
        let mut docs: HashMap<i64, i128> = HashMap::new();
        for id in (self.shop.payments.iter().map(|p| p.account_id))
            .chain(self.shop.expenses.iter().map(|e| e.account_id))
            .chain(
                self.shop
                    .lines
                    .values()
                    .flatten()
                    .filter_map(|l| l.account_id),
            )
        {
            *docs.entry(id).or_default() += 1;
        }
        for a in &self.shop.accounts {
            let cur = self.cur(a.currency.as_deref());
            let unit = self.unit(cur)?;
            let sign = if debit_grows(&a.r#type) { 1 } else { -1 };
            let ours = sums
                .get(&(self.accounts[&a.id].1, unit.id))
                .copied()
                .unwrap_or(0);
            rows.push((
                a.name.clone(),
                unit.code.clone(),
                self.minor(a.balance, cur),
                0,
                sign * ours,
                1 + docs.get(&a.id).copied().unwrap_or(0),
            ));
        }
        Ok(Self::compare(rows))
    }

    /// Every entry of the company, in the base currency: debits equal credits.
    async fn trial(&self) -> Result<Value> {
        let t = |m: &str| sarbast_posting::sql::table(self.ctx, "ledger", m);
        let q = format!(
            "select coalesce(sum(l.base_debit_minor), 0)::text, \
             coalesce(sum(l.base_credit_minor), 0)::text from {jl} l join {je} e on e.id = l.entry \
             where l.archived_at is null and e.archived_at is null and e.state in {states}",
            jl = t("journal_line")?,
            je = t("journal_entry")?,
            states = sarbast_posting::sql::COUNTED_STATES,
        );
        let mut tx = sarbast_posting::sql::read_tx(self.ctx).await?;
        let (d, c): (String, String) = sqlx::query_as(sqlx::AssertSqlSafe(q))
            .fetch_one(tx.conn())
            .await?;
        tx.commit().await?;
        Ok(json!({ "debit_minor": d, "credit_minor": c, "balanced": d == c }))
    }
}
