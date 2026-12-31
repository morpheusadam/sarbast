//! Everything the public page reads and writes, for one workspace and one checked link. Nothing
//! here ever reads a cost, a profit, an internal note or another customer's record.

use std::collections::HashMap;

use sarbast_party::util::base_unit_code;
use sarbast_posting::jalali::{from_jalali, to_jalali};
use sarbast_posting::{modules, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::{Error, Result};
use time::{Date, Duration, Month};
use uuid::Uuid;

use crate::staff::{self, alive, is_customer, now};
use crate::{APP, token};

/// Largest slip picture.
pub(crate) const PHOTO_MAX: usize = 5 * 1024 * 1024;
/// Claims a customer may have waiting, and sign-ups a shop may have waiting.
const CLAIMS_WAITING: usize = 20;
const SIGNUPS_WAITING: i64 = 300;

/// The one answer for everything that does not open: unknown, expired, revoked, switched off.
pub(crate) fn gone() -> Error {
    Error::not_found("portal.not_found")
}

pub(crate) struct Shop {
    pub name: String,
    pub phone: String,
    pub address: String,
    /// A checked data URL (`sb_setup.art.save` cleans it), or empty.
    pub logo: String,
    pub jalali: bool,
}

/// The shop behind a workspace, if it runs the edition with a customer page and is not archived.
pub(crate) async fn shop(ctx: &Ctx) -> Result<Shop> {
    let company = st::list(ctx, "setup", "company", None, &[], 1)
        .await?
        .into_iter()
        .next()
        .ok_or_else(gone)?;
    if st::bool_of(&company, "archived") || modules::edition_profile(ctx).await? != "inventory" {
        return Err(gone());
    }
    let text = |k: &str| st::str_of(&company, k).unwrap_or("").to_string();
    let code = text("country_profile");
    let profile = st::find_one(ctx, "setup", "country_profile", json!({ "code": code })).await?;
    let jalali = profile
        .as_ref()
        .and_then(|p| p.get("data"))
        .and_then(|d| d.get("calendar"))
        .and_then(Value::as_str)
        == Some("jalali");
    let logo = st::find_one(ctx, "setup", "company_art", json!({ "kind": "logo" }))
        .await?
        .and_then(|r| st::str_of(&r, "data").map(str::to_string))
        .unwrap_or_default();
    Ok(Shop {
        name: text("name"),
        phone: text("phone"),
        address: text("address"),
        logo,
        jalali,
    })
}

pub(crate) enum Who {
    Customer(Record),
    /// A sign-up that is waiting or was refused.
    SignUp(Record),
}

pub(crate) struct Link {
    pub row: Record,
    pub who: Who,
    pub preview: bool,
}

/// The link behind a secret, checked: not revoked, not expired, of an active customer or a
/// sign-up.
pub(crate) async fn link(ctx: &Ctx, secret: &str) -> Result<Link> {
    let of = json!({ "token_hash": token::hash(secret) });
    let row = st::find_one(ctx, APP, "link", of).await?.ok_or_else(gone)?;
    if !alive(&row, &now()) {
        return Err(gone());
    }
    let who = if let Some(party) = st::uuid_of(&row, "party") {
        let party = st::get(ctx, "party", "party", party).await?;
        if !is_customer(&party) {
            return Err(gone());
        }
        Who::Customer(party)
    } else {
        let reg = st::uuid_of(&row, "registration").ok_or_else(gone)?;
        Who::SignUp(st::get(ctx, APP, "registration", reg).await?)
    };
    let preview = st::bool_of(&row, "preview");
    Ok(Link { row, who, preview })
}

/// Note that the customer opened it (at most once a minute, never for the shop's own preview).
pub(crate) async fn opened(ctx: &Ctx, link: &Link) {
    let now = now();
    let recent =
        st::str_of(&link.row, "last_opened_at").is_some_and(|t| t.get(..16) == now.get(..16));
    if !link.preview && !recent {
        // two tabs at once: the loser's version is stale and the other one wrote the same thing
        let _ = staff::patch(ctx, "link", &link.row, json!({ "last_opened_at": now })).await;
    }
}

#[derive(Clone, Default)]
pub(crate) struct Unit {
    pub code: String,
    pub scale: u32,
}

/// Every unit by id, plus the base unit's code.
pub(crate) async fn units(ctx: &Ctx) -> Result<(HashMap<Uuid, Unit>, String)> {
    let mut out = HashMap::new();
    for u in st::list_all(ctx, "ledger", "unit", None, &[]).await? {
        out.insert(
            st::id_of(&u)?,
            Unit {
                code: st::str_of(&u, "code").unwrap_or("").to_string(),
                scale: u32::try_from(st::int_of(&u, "scale").unwrap_or(0)).unwrap_or(0),
            },
        );
    }
    Ok((out, base_unit_code(ctx).await?))
}

pub(crate) struct Money {
    pub units: HashMap<Uuid, Unit>,
    pub base: String,
}

impl Money {
    pub async fn load(ctx: &Ctx) -> Result<Money> {
        let (units, base) = units(ctx).await?;
        Ok(Money { units, base })
    }

    pub fn by_code(&self, code: &str) -> Unit {
        self.units
            .values()
            .find(|u| u.code == code)
            .cloned()
            .unwrap_or_else(|| Unit {
                code: code.to_string(),
                scale: 0,
            })
    }

    pub fn by_id(&self, id: Option<Uuid>) -> Unit {
        id.and_then(|i| self.units.get(&i).cloned())
            .unwrap_or_else(|| self.by_code(&self.base))
    }
}

pub(crate) struct Invoice {
    pub id: Uuid,
    pub number: String,
    pub kind: String,
    pub date: String,
    pub unit: Unit,
    pub total: i128,
    pub paid: i128,
    pub row: Record,
}

impl Invoice {
    pub fn remaining(&self) -> i128 {
        (self.total - self.paid).max(0)
    }

    /// Whether it is owed in its own currency (then the `doc_` fields hold what is shown).
    pub fn own_currency(&self) -> bool {
        st::uuid_of(&self.row, "owed_unit").is_some()
    }
}

fn invoice_of(m: &Money, row: Record) -> Result<Invoice> {
    let owed = st::uuid_of(&row, "owed_unit");
    let (total, paid) = match owed {
        Some(_) => ("doc_total_minor", "paid_doc_minor"),
        None => ("total_minor", "paid_minor"),
    };
    let text = |k: &str| st::str_of(&row, k).unwrap_or("").to_string();
    Ok(Invoice {
        id: st::id_of(&row)?,
        number: text("number"),
        kind: text("kind"),
        date: text("date"),
        unit: m.by_id(owed.or_else(|| st::uuid_of(&row, "unit"))),
        total: st::minor_of(&row, total),
        paid: st::minor_of(&row, paid),
        row,
    })
}

/// The customer's posted invoices, the newest first. Drafts and cancelled ones never show.
pub(crate) async fn invoices(ctx: &Ctx, m: &Money, party: Uuid) -> Result<Vec<Invoice>> {
    let of = json!({ "party": party.to_string(), "state": "posted" });
    st::list_all(ctx, "trade", "invoice", Some(of), &["-date", "-number"])
        .await?
        .into_iter()
        .map(|r| invoice_of(m, r))
        .collect()
}

/// One posted invoice of this customer; anyone else's is not there.
pub(crate) async fn invoice(ctx: &Ctx, m: &Money, party: Uuid, id: Uuid) -> Result<Invoice> {
    let row = st::get(ctx, "trade", "invoice", id)
        .await
        .map_err(|_| gone())?;
    if st::uuid_of(&row, "party") != Some(party) || st::str_of(&row, "state") != Some("posted") {
        return Err(gone());
    }
    invoice_of(m, row)
}

pub(crate) struct Line {
    pub name: String,
    pub qty: String,
    pub price: i128,
    pub total: i128,
}

pub(crate) async fn lines(ctx: &Ctx, inv: &Invoice) -> Result<Vec<Line>> {
    let of = json!({ "invoice": inv.id.to_string() });
    let rows = st::list_all(ctx, "trade", "invoice_line", Some(of), &["seq"]).await?;
    let (price, total) = if inv.own_currency() {
        ("doc_price_minor", "doc_total_minor")
    } else {
        ("unit_price_minor", "line_total_minor")
    };
    let mut out = Vec::new();
    for r in rows {
        let mut name = st::str_of(&r, "description").unwrap_or("").to_string();
        if name.is_empty()
            && let Some(item) = st::uuid_of(&r, "item")
        {
            let item = st::get(ctx, "stock", "item", item).await?;
            name = st::str_of(&item, "name").unwrap_or("").to_string();
        }
        out.push(Line {
            name,
            qty: qty_text(&r),
            price: st::minor_of(&r, price),
            total: st::minor_of(&r, total),
        });
    }
    Ok(out)
}

fn qty_text(r: &Record) -> String {
    let raw = match r.get("qty") {
        Some(Value::String(s)) => s.clone(),
        Some(v) => v.to_string(),
        None => String::new(),
    };
    if raw.contains('.') {
        raw.trim_end_matches('0').trim_end_matches('.').to_string()
    } else {
        raw
    }
}

pub(crate) struct Payment {
    pub date: String,
    pub from_customer: bool,
    pub unit: Unit,
    pub amount: i128,
    pub method: String,
    pub cheque: Option<String>,
}

pub(crate) async fn payments(ctx: &Ctx, m: &Money, party: Uuid) -> Result<Vec<Payment>> {
    let of = json!({ "party": party.to_string(), "state": "posted" });
    let mut out = Vec::new();
    for r in st::list_all(ctx, "money", "payment", Some(of), &["-date", "-number"]).await? {
        let method = st::str_of(&r, "method").unwrap_or("cash").to_string();
        let cheque = if method == "cheque" {
            let of = json!({ "payment": st::id_of(&r)?.to_string() });
            st::find_one(ctx, "money", "cheque", of)
                .await?
                .and_then(|c| st::str_of(&c, "status").map(str::to_string))
        } else {
            None
        };
        out.push(Payment {
            date: st::str_of(&r, "date").unwrap_or("").to_string(),
            from_customer: st::str_of(&r, "kind") == Some("receipt"),
            unit: m.by_id(st::uuid_of(&r, "unit")),
            amount: st::minor_of(&r, "amount_minor"),
            method,
            cheque,
        });
    }
    Ok(out)
}

/// What the customer owes per currency (negative: the shop owes them), the base unit first.
pub(crate) async fn balances(ctx: &Ctx, m: &Money, party: Uuid) -> Result<Vec<(Unit, i128)>> {
    let mut cells = sarbast_party::party::balances_by_unit(ctx, Some(&[party]), None)
        .await?
        .remove(&party)
        .unwrap_or_default();
    let mut out = vec![(m.by_code(&m.base), cells.remove(&m.base).unwrap_or(0))];
    // a currency the customer dealt in stays on the page when it is settled to zero
    for code in dealt_in(ctx, party).await? {
        if code != m.base {
            cells.entry(code).or_insert(0);
        }
    }
    let mut rest: Vec<(String, i128)> = cells.into_iter().collect();
    rest.sort();
    out.extend(rest.into_iter().map(|(c, v)| (m.by_code(&c), v)));
    Ok(out)
}

/// The currencies the customer ever had a debt or a credit in.
async fn dealt_in(ctx: &Ctx, party: Uuid) -> Result<Vec<String>> {
    let q = format!(
        "select distinct u.code::text from {jl} l join {je} e on e.id = l.entry \
         join {acc} a on a.id = l.account join {un} u on u.id = l.unit \
         where l.party = $1 and l.archived_at is null and e.archived_at is null \
           and e.state in {states} and a.system_key in ('ar', 'ap')",
        jl = sql::table(ctx, "ledger", "journal_line")?,
        je = sql::table(ctx, "ledger", "journal_entry")?,
        acc = sql::table(ctx, "ledger", "account")?,
        un = sql::table(ctx, "ledger", "unit")?,
        states = sql::COUNTED_STATES,
    );
    let mut tx = sql::read_tx(ctx).await?;
    let codes: Vec<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(q))
        .bind(party)
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    Ok(codes)
}

/// The statement in one currency, as the shop sees it (`sb_party.party.statement`).
pub(crate) async fn statement(ctx: &Ctx, party: Uuid, unit: &str) -> Result<Value> {
    sarbast_party::party::statement(ctx, json!({ "id": party.to_string(), "unit": unit })).await
}

pub(crate) async fn claims(ctx: &Ctx, party: Uuid, limit: u32) -> Result<Vec<Record>> {
    let of = json!({ "party": party.to_string() });
    st::list(ctx, APP, "claim", Some(of), &["-created_at"], limit).await
}

pub(crate) async fn pending_claims(ctx: &Ctx, party: Uuid) -> Result<Vec<Record>> {
    let of = json!({ "party": party.to_string(), "status": "pending" });
    st::list_all(ctx, APP, "claim", Some(of), &[]).await
}

/// What can still be reported: what remains of an invoice (or of the whole debt in a currency)
/// less the claims already waiting for it.
pub(crate) fn room(
    owed: i128,
    claims: &[Record],
    invoice: Option<Uuid>,
    unit: &str,
    m: &Money,
) -> i128 {
    let waiting: i128 = claims
        .iter()
        .filter(|c| st::str_of(c, "status") == Some("pending"))
        .filter(|c| match invoice {
            Some(i) => st::uuid_of(c, "invoice") == Some(i),
            None => m.by_id(st::uuid_of(c, "unit")).code == unit,
        })
        .map(|c| st::minor_of(c, "amount_minor"))
        .sum();
    (owed - waiting).max(0)
}

/// Why a form was not accepted: a message key of the page.
pub(crate) type Refused = &'static str;

/// Digits of any script as ASCII; other characters unchanged.
pub(crate) fn ascii_digits(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            '۰'..='۹' => char::from(b'0' + (c as u32 - '۰' as u32) as u8),
            '٠'..='٩' => char::from(b'0' + (c as u32 - '٠' as u32) as u8),
            _ => c,
        })
        .collect()
}

/// A typed amount as minor units: group marks and spaces are ignored.
pub(crate) fn parse_amount(s: &str, scale: u32) -> Option<i128> {
    let clean: String = ascii_digits(s)
        .chars()
        .filter(|c| {
            !matches!(
                c,
                ',' | '٬' | '،' | ' ' | '\u{a0}' | '\u{200f}' | '\u{200e}'
            )
        })
        .map(|c| if c == '٫' { '.' } else { c })
        .collect();
    let (whole, part) = clean.split_once('.').unwrap_or((&clean, ""));
    let digits = |t: &str| t.chars().all(|c| c.is_ascii_digit());
    if whole.is_empty()
        || whole.len() > 15
        || part.len() > scale as usize
        || !digits(whole)
        || !digits(part)
    {
        return None;
    }
    format!("{whole}{part:0<width$}", width = scale as usize)
        .parse()
        .ok()
}

/// A typed date as `YYYY-MM-DD`; with a Solar Hijri calendar `1405/10/08` means that.
pub(crate) fn parse_date(s: &str, jalali: bool) -> Option<String> {
    let clean = ascii_digits(s.trim()).replace('/', "-");
    let mut it = clean.split('-').map(|p| p.parse::<i64>().ok());
    let (y, mo, d) = (it.next()??, it.next()??, it.next()??);
    if it.next().is_some() || !(1..=12).contains(&mo) || !(1..=31).contains(&d) {
        return None;
    }
    let date = if jalali && y < 1700 {
        let date = from_jalali(y, mo, d)?;
        (to_jalali(date) == (y, mo, d)).then_some(date)?
    } else {
        let month = Month::try_from(u8::try_from(mo).ok()?).ok()?;
        Date::from_calendar_date(i32::try_from(y).ok()?, month, u8::try_from(d).ok()?).ok()?
    };
    Some(iso(date))
}

pub(crate) fn iso(d: Date) -> String {
    format!("{:04}-{:02}-{:02}", d.year(), u8::from(d.month()), d.day())
}

/// The picture types a slip may be, told by its first bytes.
pub(crate) fn image_type(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [0xFF, 0xD8, 0xFF, ..] => Some("image/jpeg"),
        [0x89, b'P', b'N', b'G', ..] => Some("image/png"),
        [
            b'R',
            b'I',
            b'F',
            b'F',
            _,
            _,
            _,
            _,
            b'W',
            b'E',
            b'B',
            b'P',
            ..,
        ] => Some("image/webp"),
        _ => None,
    }
}

#[derive(Default)]
pub(crate) struct ClaimForm {
    pub invoice: String,
    pub unit: String,
    pub amount: String,
    pub method: String,
    pub date: String,
    pub reference: String,
    pub due: String,
    pub note: String,
    pub nonce: String,
    pub confirmed: bool,
    pub photo: Vec<u8>,
}

pub(crate) enum ClaimOutcome {
    Saved,
    Refused(Refused),
}

fn cut(s: &str, max: usize) -> String {
    s.trim().chars().take(max).collect()
}

/// Keep a reported payment. It changes nothing in the books.
pub(crate) async fn submit_claim(
    ctx: &Ctx,
    shop: &Shop,
    party: Uuid,
    form: &ClaimForm,
) -> Result<ClaimOutcome> {
    sotun_engine::unit(ctx, Box::pin(claim_in_unit(ctx, shop, party, form))).await
}

async fn claim_in_unit(
    ctx: &Ctx,
    shop: &Shop,
    party: Uuid,
    form: &ClaimForm,
) -> Result<ClaimOutcome> {
    use ClaimOutcome::Refused as No;
    let m = Money::load(ctx).await?;
    let nonce = cut(&form.nonce, 60);
    let nonce = (!nonce.is_empty()).then(|| format!("{party}:{nonce}"));
    if let Some(n) = &nonce
        && st::find_one(ctx, APP, "claim", json!({ "nonce": n }))
            .await?
            .is_some()
    {
        return Ok(ClaimOutcome::Saved);
    }
    let waiting = pending_claims(ctx, party).await?;
    if waiting.len() >= CLAIMS_WAITING {
        return Ok(No("err_too_many"));
    }
    let invoice_id = Uuid::parse_str(&form.invoice).ok();
    let (unit, owed) = match invoice_id {
        Some(id) => {
            let inv = invoice(ctx, &m, party, id).await?;
            if inv.kind != "sale" {
                return Err(gone());
            }
            let owed = inv.remaining();
            (inv.unit, owed)
        }
        None => {
            let code = if form.unit.is_empty() {
                &m.base
            } else {
                &form.unit
            };
            let owed = balances(ctx, &m, party)
                .await?
                .into_iter()
                .find(|(u, _)| &u.code == code);
            match owed {
                Some((u, v)) => (u, v),
                None => return Ok(No("err_amount")),
            }
        }
    };
    let Some(amount) = parse_amount(&form.amount, unit.scale).filter(|a| *a > 0) else {
        return Ok(No("err_amount"));
    };
    if amount > room(owed, &waiting, invoice_id, &unit.code, &m) {
        return Ok(No("err_too_much"));
    }
    let method = match form.method.as_str() {
        x @ ("cash" | "card" | "transfer" | "cheque") => x,
        _ => return Ok(No("err_method")),
    };
    let today: String = sarbast_posting::clock::today(ctx).await?;
    let date = if form.date.trim().is_empty() {
        Some(today.clone())
    } else {
        parse_date(&form.date, shop.jalali)
    };
    let Some(date) = date.filter(|d| *d <= today) else {
        return Ok(No("err_date"));
    };
    let reference = cut(&ascii_digits(&form.reference), 120);
    let due = if method == "cheque" {
        let Some(due) = parse_date(&form.due, shop.jalali) else {
            return Ok(No("err_due"));
        };
        if reference.is_empty() {
            return Ok(No("err_cheque_number"));
        }
        Some(due)
    } else {
        None
    };
    let photo = if form.photo.is_empty() {
        None
    } else {
        match image_type(&form.photo) {
            Some(kind) if form.photo.len() <= PHOTO_MAX => Some(kind),
            _ => return Ok(No("err_photo")),
        }
    };
    if !form.confirmed && staff::reference_used(ctx, party, &reference, None).await? {
        return Ok(No("warn_duplicate"));
    }
    let unit_id = m
        .units
        .iter()
        .find(|(_, u)| u.code == unit.code)
        .map(|(id, _)| id.to_string());
    let mut row = json!({
        "party": party.to_string(),
        "unit": unit_id,
        "amount_minor": st::minor_json(amount),
        "method": method,
        "date": date,
        "reference": reference,
        "note": cut(&form.note, 300),
        "status": "pending",
        "nonce": nonce,
    });
    if let Some(i) = invoice_id {
        row["invoice"] = json!(i.to_string());
    }
    if let Some(d) = due {
        row["cheque_due_date"] = json!(d);
    }
    let row = st::create(ctx, APP, "claim", &st::rec(row), &[]).await?;
    if let Some(kind) = photo {
        use base64::Engine as _;
        let file = json!({
            "owner_kind": "portal_claim",
            "owner_id": st::id_of(&row)?.to_string(),
            "role": "slip",
            "name": "slip",
            "content_type": kind,
            "data_base64": base64::engine::general_purpose::STANDARD.encode(&form.photo),
        });
        sarbast_setup::attachment::add(ctx, &file).await?;
    }
    Ok(ClaimOutcome::Saved)
}

/// A mobile number as one form: digits only, Iran and Iraq country codes turned into a leading 0.
pub(crate) fn mobile(s: &str) -> Option<String> {
    let typed = ascii_digits(s.trim());
    if !typed
        .chars()
        .all(|c| c.is_ascii_digit() || matches!(c, '+' | ' ' | '-' | '(' | ')'))
    {
        return None;
    }
    let mut d: String = typed.chars().filter(char::is_ascii_digit).collect();
    for code in ["0098", "00964"] {
        if let Some(rest) = d.strip_prefix(code) {
            d = format!("0{rest}");
        }
    }
    for code in ["98", "964"] {
        if d.len() == code.len() + 10 && d.starts_with(code) {
            d = format!("0{}", &d[code.len()..]);
        }
    }
    if d.len() == 10 && d.starts_with(['9', '7']) {
        d.insert(0, '0');
    }
    (10..=15).contains(&d.len()).then_some(d)
}

/// The part of a mobile number that is the same however it was typed.
pub(crate) fn tail(mobile: &str) -> &str {
    &mobile[mobile.len().saturating_sub(10)..]
}

/// Which of these numbers (as [`tail`]) a customer already has, with that customer's name.
pub(crate) async fn holders(ctx: &Ctx, tails: &[String]) -> Result<HashMap<String, String>> {
    let parties = sql::table(ctx, "party", "party")?;
    let q = format!(
        "select distinct on (t) t, name from (\
           select p.name::text as name, \
                  right(regexp_replace(coalesce(v, ''), '\\D', '', 'g'), 10) as t \
           from {parties} p cross join lateral \
                (values (p.phone), (p.phone2), (p.phone3), (p.phone4)) x(v) \
           where p.archived_at is null) s \
         where t = any($1) order by t, name"
    );
    let mut tx = sql::read_tx(ctx).await?;
    let found: Vec<(String, String)> = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .bind(tails)
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    Ok(found.into_iter().collect())
}

/// Whether a customer or a sign-up that was not refused already has this number.
async fn mobile_known(ctx: &Ctx, mobile: &str) -> Result<bool> {
    let parties = sql::table(ctx, "party", "party")?;
    let signups = sql::table(ctx, APP, "registration")?;
    let last =
        |col: &str| format!("right(regexp_replace(coalesce({col}, ''), '\\D', '', 'g'), 10) = $1");
    let q = format!(
        "select exists(select 1 from {parties} where archived_at is null and ({} or {} or {} or {})) \
         or exists(select 1 from {signups} where archived_at is null and status::text <> 'rejected' and {})",
        last("phone"),
        last("phone2"),
        last("phone3"),
        last("phone4"),
        last("mobile"),
    );
    let tail = tail(mobile);
    let mut tx = sql::read_tx(ctx).await?;
    let (found,): (bool,) = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .bind(tail)
        .fetch_one(tx.conn())
        .await?;
    tx.commit().await?;
    Ok(found)
}

/// The page of the active customer who has this number, open for a day; `None` when nobody has it.
/// Only for someone who proved the number with a code.
pub(crate) async fn log_in(ctx: &Ctx, mobile: &str) -> Result<Option<String>> {
    let parties = sql::table(ctx, "party", "party")?;
    let q = format!(
        "select id from {parties} where archived_at is null and active \
           and kind::text in ('customer', 'both') \
           and $1 in (select right(regexp_replace(coalesce(v, ''), '\\D', '', 'g'), 10) \
                      from (values (phone), (phone2), (phone3), (phone4)) x(v)) \
         order by created_at limit 1"
    );
    let mut tx = sql::read_tx(ctx).await?;
    let found: Option<(Uuid,)> = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .bind(tail(mobile))
        .fetch_optional(tx.conn())
        .await?;
    tx.commit().await?;
    let Some((party,)) = found else {
        return Ok(None);
    };
    let link = staff::new_link(ctx, Some(party), None, Duration::days(1), false).await?;
    Ok(link["path"].as_str().map(str::to_string))
}

#[derive(Default)]
pub(crate) struct SignUpForm {
    pub name: String,
    pub mobile: String,
    pub email: String,
    pub address: String,
    /// Not a sign-up: a known customer asks for their page with a code.
    pub login: bool,
}

/// Whether this secret is the shop's current sign-up link.
pub(crate) async fn signup_open(ctx: &Ctx, secret: &str) -> Result<()> {
    let row = st::list(ctx, APP, "setting", None, &["created_at"], 1)
        .await?
        .into_iter()
        .next()
        .ok_or_else(gone)?;
    match st::str_of(&row, "register_code") {
        Some(code) if code == secret => Ok(()),
        _ => Err(gone()),
    }
}

/// What is wrong with a sign-up as typed, or its mobile number in the stored form. It says nothing
/// about whether the number is known.
pub(crate) async fn check(
    ctx: &Ctx,
    form: &SignUpForm,
) -> Result<std::result::Result<String, Refused>> {
    if form.login {
        return Ok(mobile(&form.mobile).ok_or("err_mobile"));
    }
    let name = cut(&form.name, 200);
    if name.chars().count() < 2 {
        return Ok(Err("err_name"));
    }
    let Some(number) = mobile(&form.mobile) else {
        return Ok(Err("err_mobile"));
    };
    let email = cut(&form.email, 120);
    if !email.is_empty() && !(email.contains('@') && !email.contains(char::is_whitespace)) {
        return Ok(Err("err_email"));
    }
    if staff::waiting(ctx, "registration").await? >= SIGNUPS_WAITING {
        return Ok(Err("err_closed"));
    }
    Ok(Ok(number))
}

/// Keep a sign-up and give back the path of their own page, or why not. Only someone who proved
/// the number is told it is already registered; anyone else gets the same answer for every number,
/// and the shop sees whose it is.
pub(crate) async fn sign_up(
    ctx: &Ctx,
    form: &SignUpForm,
    proven: bool,
) -> Result<std::result::Result<String, Refused>> {
    let number = match check(ctx, form).await? {
        Ok(number) => number,
        Err(why) => return Ok(Err(why)),
    };
    if proven && mobile_known(ctx, &number).await? {
        return Ok(Err("err_known"));
    }
    let row = json!({
        "name": cut(&form.name, 200),
        "mobile": number,
        "email": cut(&form.email, 120),
        "address": cut(&form.address, 300),
        "status": "pending",
    });
    let path = sotun_engine::unit(ctx, async {
        let row = st::create(ctx, APP, "registration", &st::rec(row), &[]).await?;
        let life = Duration::days(staff::LINK_DAYS);
        let link = staff::new_link(ctx, None, Some(st::id_of(&row)?), life, false).await?;
        Ok::<_, Error>(link["path"].as_str().unwrap_or("").to_string())
    })
    .await?;
    Ok(Ok(path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn amounts() {
        assert_eq!(parse_amount("۲٬۴۰۰٬۰۰۰", 0), Some(2_400_000));
        assert_eq!(parse_amount("1,250.5", 2), Some(125_050));
        assert_eq!(parse_amount("12.5", 0), None);
        assert_eq!(parse_amount("-4", 0), None);
        assert_eq!(parse_amount("", 0), None);
    }

    #[test]
    fn dates() {
        assert_eq!(parse_date("۱۴۰۵/۱/۱", true).as_deref(), Some("2026-03-21"));
        assert_eq!(
            parse_date("2026-12-29", true).as_deref(),
            Some("2026-12-29")
        );
        assert_eq!(parse_date("1405/12/31", true), None);
        assert_eq!(parse_date("2026-02-30", false), None);
    }

    #[test]
    fn mobiles() {
        for typed in [
            "09350000001",
            "۰۹۳۵۰۰۰۰۰۰۱",
            "+98 935 000 0001",
            "00989350000001",
            "9350000001",
        ] {
            assert_eq!(mobile(typed).as_deref(), Some("09350000001"), "{typed}");
        }
        assert_eq!(mobile("123"), None);
        assert_eq!(mobile("0935abc0001"), None);
    }
}
