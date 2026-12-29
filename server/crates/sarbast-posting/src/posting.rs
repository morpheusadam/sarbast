//! Journal posting (SB-10). The only code that writes `ledger.journal_entry` and
//! `ledger.journal_line`; the HTTP doors are forbidden from both models by `ledger/policies.yaml`.
//!
//! `post` validates, writes a draft entry and its lines, then flips the entry to `posted` with one
//! version-checked update. Every step is safe to repeat: the idempotency key
//! `source_kind|source_id|purpose` is stored in the unique `idem_key`, so a retry after a crash
//! finishes the same entry instead of creating a second one.
//!
//! `reverse` posts a mirror entry (debits and credits swapped, `reverses` = the original) and then
//! marks the original `reversed`. Reports count `posted` and `reversed` entries together.

use std::collections::{BTreeMap, HashMap};

use serde_json::{Value, json};
use sotun_kernel::{Ctx, Event};
use sotun_store::Record;
use sotun_types::Result;
use time::{Date, Month, OffsetDateTime};
use uuid::Uuid;

use crate::errors::Code;
use crate::st;

const APP: &str = "ledger";
const ENTRY: &str = "journal_entry";
const LINE: &str = "journal_line";
const ENGINE: &[&str] = &["state", "posted_at", "archived", "reject_reason"];

/// Event emitted after an entry is posted (payload: entry_id, date, source_kind, source_id,
/// purpose, reverses).
pub const EVENT_POSTED: &str = "sb_ledger.entry.posted.v1";

/// Which account a line hits.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AccountRef {
    Id(Uuid),
    /// `ledger.account.system_key`, see [`crate::keys`].
    SystemKey(String),
}

impl AccountRef {
    pub fn key(k: &str) -> Self {
        AccountRef::SystemKey(k.to_string())
    }
    fn label(&self) -> String {
        match self {
            AccountRef::Id(i) => i.to_string(),
            AccountRef::SystemKey(k) => k.clone(),
        }
    }
}

/// One line of a draft entry. Amounts are minor units of `unit_code`; the `base_*` amounts are the
/// same value in the company base unit.
#[derive(Debug, Clone)]
pub struct LineDraft {
    pub account: AccountRef,
    pub unit_code: String,
    pub debit_minor: i128,
    pub credit_minor: i128,
    pub base_debit_minor: i128,
    pub base_credit_minor: i128,
    pub party_id: Option<Uuid>,
    pub memo: Option<String>,
    /// Settlement date of a party line (`YYYY-MM-DD`); none means the entry date.
    pub value_date: Option<String>,
    /// The rate this line was converted at when it differs from the document rate (decimal string,
    /// up to 12 places). Informational: the stored `base_*` amounts are the truth.
    pub rate: Option<String>,
}

impl LineDraft {
    /// A debit line; the base amount defaults to the same number (base-currency line).
    pub fn dr(account: AccountRef, unit_code: &str, amount: i128) -> Self {
        Self {
            account,
            unit_code: unit_code.to_string(),
            debit_minor: amount,
            credit_minor: 0,
            base_debit_minor: amount,
            base_credit_minor: 0,
            party_id: None,
            memo: None,
            value_date: None,
            rate: None,
        }
    }
    /// A credit line; the base amount defaults to the same number.
    pub fn cr(account: AccountRef, unit_code: &str, amount: i128) -> Self {
        Self {
            account,
            unit_code: unit_code.to_string(),
            debit_minor: 0,
            credit_minor: amount,
            base_debit_minor: 0,
            base_credit_minor: amount,
            party_id: None,
            memo: None,
            value_date: None,
            rate: None,
        }
    }
    /// Override the base amount (foreign-currency line). It goes on the same side as the line.
    pub fn with_base(mut self, base_minor: i128) -> Self {
        if self.debit_minor > 0 {
            self.base_debit_minor = base_minor;
            self.base_credit_minor = 0;
        } else {
            self.base_credit_minor = base_minor;
            self.base_debit_minor = 0;
        }
        self
    }
    pub fn party(mut self, party_id: Uuid) -> Self {
        self.party_id = Some(party_id);
        self
    }
    pub fn value_date(mut self, date: &str) -> Self {
        self.value_date = Some(date.to_string());
        self
    }
    pub fn memo(mut self, memo: &str) -> Self {
        self.memo = Some(memo.to_string());
        self
    }
    /// Record the per-line rate (see [`LineDraft::rate`]).
    pub fn rate(mut self, rate: &str) -> Self {
        self.rate = Some(rate.to_string());
        self
    }
}

/// How a rate was obtained; the values stored in `journal_entry.rate_source`.
pub const RATE_SOURCES: [&str; 6] = [
    "manual",
    "carried",
    "base",
    "table",
    "er_api",
    "iran_market",
];

/// The rate a money document was converted at (docs: `Eqtesad-Specs/currency-rate-model.md`).
/// All parts are optional on the stored header; a document that converts nothing carries none.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct DocRate {
    /// The document currency (a unit code).
    pub doc_unit: String,
    /// Base units per one unit of `doc_unit`, a decimal string with at most 12 places.
    pub rate: String,
    /// One of [`RATE_SOURCES`].
    pub source: String,
    /// The date of the rate row used (`YYYY-MM-DD`), when it came from a table.
    pub date: Option<String>,
    /// When the rate was fetched or typed (RFC 3339), when known.
    pub at: Option<String>,
}

/// One side of a posting: the only way a capability should build a line that moves value in a
/// unit. `base_minor` is the same value in the base unit; `rate_ref` is the per-line rate when it
/// differs from the document rate. See `Eqtesad-Specs/currency-rate-model.md`.
#[derive(Debug, Clone)]
pub struct Leg {
    pub account: AccountRef,
    pub unit_code: String,
    /// Positive amount in minor units of `unit_code`.
    pub amount_minor: i128,
    /// True for a debit, false for a credit.
    pub debit: bool,
    /// The base-unit value; `None` means the unit is the base unit (base == amount).
    pub base_minor: Option<i128>,
    pub rate_ref: Option<String>,
}

impl Leg {
    pub fn dr(account: AccountRef, unit_code: &str, amount_minor: i128) -> Self {
        Self::new(account, unit_code, amount_minor, true)
    }
    pub fn cr(account: AccountRef, unit_code: &str, amount_minor: i128) -> Self {
        Self::new(account, unit_code, amount_minor, false)
    }
    fn new(account: AccountRef, unit_code: &str, amount_minor: i128, debit: bool) -> Self {
        Self {
            account,
            unit_code: unit_code.to_string(),
            amount_minor,
            debit,
            base_minor: None,
            rate_ref: None,
        }
    }
    pub fn base(mut self, base_minor: i128) -> Self {
        self.base_minor = Some(base_minor);
        self
    }
    pub fn rate_ref(mut self, rate: &str) -> Self {
        self.rate_ref = Some(rate.to_string());
        self
    }
    /// The stored line shape.
    pub fn into_line(self) -> LineDraft {
        let mut l = if self.debit {
            LineDraft::dr(self.account, &self.unit_code, self.amount_minor)
        } else {
            LineDraft::cr(self.account, &self.unit_code, self.amount_minor)
        };
        if let Some(b) = self.base_minor {
            l = l.with_base(b);
        }
        l.rate = self.rate_ref;
        l
    }
}

/// An entry to post. `source_kind` + `source_id` + `purpose` form the idempotency key; leave
/// `source_kind` empty for a one-off manual entry without one.
#[derive(Debug, Clone, Default)]
pub struct EntryDraft {
    /// `YYYY-MM-DD`.
    pub date: String,
    pub memo: String,
    pub source_kind: String,
    pub source_id: String,
    pub purpose: String,
    /// Optional printed number (take it from [`crate::numbering::next`]).
    pub number: Option<String>,
    pub lines: Vec<LineDraft>,
    /// The document rate, when the entry converts a foreign unit.
    pub rate: Option<DocRate>,
}

/// A line as stored.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PostedLine {
    pub id: Uuid,
    pub seq: i64,
    pub account_id: Uuid,
    pub unit_id: Uuid,
    pub debit_minor: i128,
    pub credit_minor: i128,
    pub base_debit_minor: i128,
    pub base_credit_minor: i128,
    pub party_id: Option<Uuid>,
    pub memo: Option<String>,
}

/// The result of `post` / `reverse`.
#[derive(Debug, Clone)]
pub struct PostedEntry {
    pub id: Uuid,
    pub number: Option<String>,
    pub date: String,
    /// `posted` (or `reversed` when replaying an entry that was reversed later).
    pub state: String,
    pub version: i64,
    /// False when the idempotency key already existed and the stored entry is returned.
    pub created: bool,
    pub lines: Vec<PostedLine>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct RLine {
    account: Uuid,
    unit: Uuid,
    debit: i128,
    credit: i128,
    base_debit: i128,
    base_credit: i128,
    party: Option<Uuid>,
    memo: Option<String>,
    value_date: Option<String>,
    rate: Option<String>,
}

struct Header {
    number: Option<String>,
    date: String,
    memo: Option<String>,
    source_kind: Option<String>,
    source_id: Option<String>,
    purpose: Option<String>,
    idem_key: Option<String>,
    reverses: Option<Uuid>,
    rate: Option<(Uuid, DocRate)>,
}

fn nonempty(s: &str) -> Option<String> {
    let t = s.trim();
    if t.is_empty() {
        None
    } else {
        Some(t.to_string())
    }
}

/// Check `YYYY-MM-DD` and return it unchanged.
pub fn check_date(s: &str) -> Result<String> {
    let bad = || {
        Code::Validation.with(
            format!("`{s}` is not a date (YYYY-MM-DD)"),
            &[("field", "date".into()), ("value", s.to_string())],
        )
    };
    let mut it = s.split('-');
    let (y, m, d) = (it.next(), it.next(), it.next());
    if it.next().is_some() || s.len() != 10 {
        return Err(bad());
    }
    let (Some(y), Some(m), Some(d)) = (y, m, d) else {
        return Err(bad());
    };
    let y: i32 = y.parse().map_err(|_| bad())?;
    let m: u8 = m.parse().map_err(|_| bad())?;
    let d: u8 = d.parse().map_err(|_| bad())?;
    let month = Month::try_from(m).map_err(|_| bad())?;
    Date::from_calendar_date(y, month, d).map_err(|_| bad())?;
    Ok(s.to_string())
}

fn now_rfc3339() -> String {
    let t = OffsetDateTime::now_utc();
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        t.year(),
        u8::from(t.month()),
        t.day(),
        t.hour(),
        t.minute(),
        t.second()
    )
}

fn idem_key(d: &EntryDraft) -> Option<String> {
    if d.source_kind.trim().is_empty() {
        None
    } else {
        Some(format!("{}|{}|{}", d.source_kind, d.source_id, d.purpose))
    }
}

/// Pure checks and the balance rule. No database access.
fn check_lines(d: &EntryDraft) -> Result<()> {
    if d.lines.is_empty() {
        return Err(Code::Validation.with("an entry needs at least one line", &[]));
    }
    let mut per_unit: BTreeMap<&str, i128> = BTreeMap::new();
    let (mut base_dr, mut base_cr) = (0i128, 0i128);
    for (i, l) in d.lines.iter().enumerate() {
        let n = (i + 1).to_string();
        if l.debit_minor < 0
            || l.credit_minor < 0
            || l.base_debit_minor < 0
            || l.base_credit_minor < 0
        {
            return Err(Code::Validation.with("amounts cannot be negative", &[("line", n)]));
        }
        if (l.debit_minor > 0) == (l.credit_minor > 0) {
            return Err(Code::Validation.with(
                "a line is either a debit or a credit, with a positive amount",
                &[("line", n)],
            ));
        }
        // the base amount sits on the same side as the line, never on the other one
        let other_side_base = if l.debit_minor > 0 {
            l.base_credit_minor
        } else {
            l.base_debit_minor
        };
        if other_side_base != 0 {
            return Err(Code::Validation.with(
                "a base amount must sit on the same side as its line",
                &[("line", n)],
            ));
        }
        *per_unit.entry(l.unit_code.as_str()).or_insert(0) += l.debit_minor - l.credit_minor;
        base_dr += l.base_debit_minor;
        base_cr += l.base_credit_minor;
    }
    for (unit, diff) in per_unit {
        if diff != 0 {
            return Err(Code::EntryUnbalanced.with(
                format!("unit {unit} is off by {diff}"),
                &[("unit", unit.to_string()), ("diff", diff.to_string())],
            ));
        }
    }
    if base_dr != base_cr {
        return Err(Code::EntryUnbalanced.with(
            format!("base amounts are off by {}", base_dr - base_cr),
            &[
                ("unit", "base".into()),
                ("diff", (base_dr - base_cr).to_string()),
            ],
        ));
    }
    Ok(())
}

/// The company base unit, when the company is set up (books without one skip the base-unit rule).
async fn base_unit_id(ctx: &Ctx) -> Result<Option<Uuid>> {
    let company = st::list(ctx, "setup", "company", None, &[], 1).await?;
    Ok(company.first().and_then(|c| st::uuid_of(c, "base_unit")))
}

/// The balance rules on resolved lines (units by id): every amount is non-negative and a line has
/// exactly one positive side; the base amount sits on the line's side; a line in the base unit has
/// base == amount; every unit balances on its own and so does the base total. Pure.
///
/// Run on the intended lines before anything is written and again on the stored lines before the
/// entry is flipped to `posted`.
fn verify_rlines(lines: &[RLine], base_unit: Option<Uuid>) -> Result<()> {
    if lines.is_empty() {
        return Err(Code::Validation.with("an entry needs at least one line", &[]));
    }
    let mut per_unit: BTreeMap<Uuid, i128> = BTreeMap::new();
    let (mut base_dr, mut base_cr) = (0i128, 0i128);
    for (i, l) in lines.iter().enumerate() {
        let n = (i + 1).to_string();
        let bad = |msg: &str| Err(Code::Validation.with(msg, &[("line", n.clone())]));
        if l.debit < 0 || l.credit < 0 || l.base_debit < 0 || l.base_credit < 0 {
            return bad("amounts cannot be negative");
        }
        if (l.debit > 0) == (l.credit > 0) {
            return bad("a line is either a debit or a credit, with a positive amount");
        }
        let (amount, same, other) = if l.debit > 0 {
            (l.debit, l.base_debit, l.base_credit)
        } else {
            (l.credit, l.base_credit, l.base_debit)
        };
        if other != 0 {
            return bad("a base amount must sit on the same side as its line");
        }
        if base_unit == Some(l.unit) && same != amount {
            return bad("a line in the base unit must carry base amount equal to its amount");
        }
        *per_unit.entry(l.unit).or_insert(0) += l.debit - l.credit;
        base_dr += l.base_debit;
        base_cr += l.base_credit;
    }
    for (unit, diff) in per_unit {
        if diff != 0 {
            return Err(Code::EntryUnbalanced.with(
                format!("unit {unit} is off by {diff}"),
                &[("unit", unit.to_string()), ("diff", diff.to_string())],
            ));
        }
    }
    if base_dr != base_cr {
        return Err(Code::EntryUnbalanced.with(
            format!("base amounts are off by {}", base_dr - base_cr),
            &[
                ("unit", "base".into()),
                ("diff", (base_dr - base_cr).to_string()),
            ],
        ));
    }
    Ok(())
}

/// The code of the closed period that holds `date`, if any.
pub async fn closed_period_code(ctx: &Ctx, date: &str) -> Result<Option<String>> {
    period_code(ctx, date, false).await
}

async fn period_code(ctx: &Ctx, date: &str, locked_only: bool) -> Result<Option<String>> {
    let mut filter = json!({
        "state": "closed",
        "start_date": { "lte": date },
        "end_date": { "gte": date },
    });
    if locked_only {
        filter["locked"] = true.into();
    }
    let closed = st::find_one(ctx, APP, "period", filter).await?;
    Ok(closed.map(|p| st::str_of(&p, "code").unwrap_or("").to_string()))
}

/// The last day locked by a day close (`ledger.day_close` rows the owner has not reopened).
pub async fn locked_through(ctx: &Ctx) -> Result<Option<String>> {
    Ok(last_locked_day(ctx)
        .await?
        .and_then(|r| st::str_of(&r, "date").map(str::to_string)))
}

/// The latest `ledger.day_close` row that is still in force, however many later days were reopened.
pub async fn last_locked_day(ctx: &Ctx) -> Result<Option<sotun_store::Record>> {
    let q = Some(json!({ "reopened": false }));
    let rows = st::list(ctx, APP, "day_close", q, &["-date"], 1).await?;
    Ok(rows.into_iter().next())
}

/// The purpose of the year closing entry. The year is closed after its last day was, so this entry
/// passes the day lock; a closed or locked period still refuses it.
pub const CLOSING: &str = "closing";

/// `period_closed` when nothing may be booked on `date` any more. For documents that move stock
/// without a journal entry; [`post`] checks by itself.
pub async fn check_open(ctx: &Ctx, date: &str) -> Result<()> {
    check_period(ctx, date, "", false).await
}

/// The day to reverse a corrected document on: its own, so that the period it was booked in nets
/// out; today when nothing may be posted into that day any more.
pub async fn reversal_day(ctx: &Ctx, original: &str) -> Result<String> {
    let allowed = match check_period(ctx, original, "reversal", false).await {
        Ok(()) => check_backdate(ctx, original, "reversal").await,
        closed => closed,
    };
    match allowed {
        Ok(()) => Ok(original.to_string()),
        Err(e)
            if [Code::PeriodClosed, Code::Validation]
                .iter()
                .any(|c| e.code.as_str() == c.as_str()) =>
        {
            crate::clock::today(ctx).await
        }
        Err(e) => Err(e),
    }
}

async fn check_period(ctx: &Ctx, date: &str, purpose: &str, year_end: bool) -> Result<()> {
    crate::sql::hold_books(ctx, false).await?;
    if purpose != CLOSING
        && let Some(lock) = locked_through(ctx).await?
        && date <= lock.as_str()
    {
        return Err(Code::PeriodClosed.with(
            format!("the day {lock} is closed; {date} cannot be posted into"),
            &[
                ("date", date.to_string()),
                ("period", "day".to_string()),
                ("lock", lock),
            ],
        ));
    }
    if let Some(code) = period_code(ctx, date, year_end).await? {
        return Err(Code::PeriodClosed.with(
            format!("the period {code} is closed"),
            &[("date", date.to_string()), ("period", code)],
        ));
    }
    Ok(())
}

fn julian_day(d: &str) -> Option<i32> {
    let mut p = d.splitn(3, '-').map(str::parse::<u16>);
    let (y, m, d) = (p.next()?.ok()?, p.next()?.ok()?, p.next()?.ok()?);
    let month = Month::try_from(u8::try_from(m).ok()?).ok()?;
    let day = u8::try_from(d).ok()?;
    Date::from_calendar_date(i32::from(y), month, day)
        .ok()
        .map(Date::to_julian_day)
}

fn is_manager(ctx: &Ctx) -> bool {
    ctx.principal
        .roles
        .iter()
        .any(|r| r == "owner" || r == "admin")
}

/// Refuse a document dated more than the company's `backdate_days` before today, unless an owner
/// or admin posts it. An empty setting means no limit; the opening balance is never limited.
async fn check_backdate(ctx: &Ctx, date: &str, source_kind: &str) -> Result<()> {
    if is_manager(ctx) || matches!(source_kind, "opening" | "ledger.opening") {
        return Ok(());
    }
    let company = st::list(ctx, "setup", "company", None, &[], 1).await?;
    let Some(limit) = company.first().and_then(|c| match c.get("backdate_days")? {
        Value::String(s) => s.trim().parse::<i32>().ok(),
        v => v.as_i64().and_then(|n| i32::try_from(n).ok()),
    }) else {
        return Ok(());
    };
    let today = crate::clock::today(ctx).await?;
    if let (Some(d), Some(t)) = (julian_day(date), julian_day(&today))
        && t - d > limit
    {
        let msg = format!("{date} is more than {limit} days back; an owner or admin can post it");
        return Err(Code::Validation
            .error()
            .detail(msg.clone())
            .with_errors(vec![sotun_types::FieldError::new(
                "date",
                "ledger.date_too_old",
                msg,
            )]));
    }
    Ok(())
}

async fn unit_id_of(ctx: &Ctx, code: &str) -> Result<Uuid> {
    let r = st::find_one(ctx, APP, "unit", json!({ "code": code }))
        .await?
        .ok_or_else(|| {
            Code::NotFound.with(
                format!("unit `{code}` does not exist"),
                &[("unit", code.to_string())],
            )
        })?;
    st::id_of(&r)
}

/// A rate string: a positive decimal with at most 12 places.
pub fn valid_rate(s: &str) -> bool {
    use rust_decimal::Decimal;
    s.parse::<Decimal>()
        .is_ok_and(|d| d > Decimal::ZERO && d.scale() <= 12)
}

fn check_rates(d: &EntryDraft) -> Result<()> {
    let bad = |field: &str, msg: &str| {
        Err(Code::Validation.with(msg.to_string(), &[("field", field.to_string())]))
    };
    if let Some(r) = &d.rate {
        if !valid_rate(&r.rate) {
            return bad(
                "rate",
                "the rate must be a positive decimal with at most 12 places",
            );
        }
        if !RATE_SOURCES.contains(&r.source.as_str()) {
            return bad(
                "rate_source",
                "the rate source is not one of the known sources",
            );
        }
        if r.doc_unit.trim().is_empty() {
            return bad("doc_unit", "a document rate needs its currency");
        }
    }
    for l in &d.lines {
        if l.rate.as_deref().is_some_and(|x| !valid_rate(x)) {
            return bad(
                "rate",
                "a line rate must be a positive decimal with at most 12 places",
            );
        }
    }
    Ok(())
}

async fn resolve(ctx: &Ctx, d: &EntryDraft) -> Result<Vec<RLine>> {
    let mut units: HashMap<String, Uuid> = HashMap::new();
    let mut accounts: HashMap<String, Uuid> = HashMap::new();
    let mut out = Vec::with_capacity(d.lines.len());
    for l in &d.lines {
        let unit = match units.get(&l.unit_code) {
            Some(u) => *u,
            None => {
                let r = st::find_one(ctx, APP, "unit", json!({ "code": l.unit_code }))
                    .await?
                    .ok_or_else(|| {
                        Code::NotFound.with(
                            format!("unit `{}` does not exist", l.unit_code),
                            &[("unit", l.unit_code.clone())],
                        )
                    })?;
                let id = st::id_of(&r)?;
                units.insert(l.unit_code.clone(), id);
                id
            }
        };
        let akey = l.account.label();
        let account = match accounts.get(&akey) {
            Some(a) => *a,
            None => {
                let r = match &l.account {
                    AccountRef::Id(id) => st::get(ctx, APP, "account", *id).await?,
                    AccountRef::SystemKey(k) => {
                        match st::find_one(ctx, APP, "account", json!({ "system_key": k })).await? {
                            Some(r) => r,
                            None => seed_system_account(ctx, k, unit).await?,
                        }
                    }
                };
                let postable = !st::bool_of(&r, "is_group")
                    && r.get("active").and_then(Value::as_bool).unwrap_or(true);
                if !postable {
                    return Err(Code::AccountNotPostable.with(
                        format!("account {akey} is a group or inactive"),
                        &[
                            ("account", akey.clone()),
                            ("code", st::str_of(&r, "code").unwrap_or("").to_string()),
                        ],
                    ));
                }
                let id = st::id_of(&r)?;
                accounts.insert(akey, id);
                id
            }
        };
        out.push(RLine {
            account,
            unit,
            debit: l.debit_minor,
            credit: l.credit_minor,
            base_debit: l.base_debit_minor,
            base_credit: l.base_credit_minor,
            party: l.party_id,
            memo: l.memo.clone(),
            value_date: l.value_date.as_deref().map(check_date).transpose()?,
            rate: l.rate.clone(),
        });
    }
    Ok(out)
}

async fn find_by_idem(ctx: &Ctx, key: &str) -> Result<Option<Record>> {
    st::find_one(ctx, APP, ENTRY, json!({ "idem_key": key })).await
}

async fn load_lines(ctx: &Ctx, entry_id: Uuid) -> Result<Vec<Record>> {
    st::list_all(
        ctx,
        APP,
        LINE,
        Some(json!({ "entry": entry_id.to_string() })),
        &["seq"],
    )
    .await
}

/// A stored line as an `RLine`. An amount that does not parse is an internal error, never a zero.
fn to_rline(r: &Record) -> Result<RLine> {
    Ok(RLine {
        account: st::uuid_of(r, "account").ok_or_else(sotun_types::Error::internal)?,
        unit: st::uuid_of(r, "unit").ok_or_else(sotun_types::Error::internal)?,
        debit: st::minor_checked(r, "debit_minor")?,
        credit: st::minor_checked(r, "credit_minor")?,
        base_debit: st::minor_checked(r, "base_debit_minor")?,
        base_credit: st::minor_checked(r, "base_credit_minor")?,
        party: st::uuid_of(r, "party"),
        memo: st::str_of(r, "memo").map(str::to_string),
        value_date: st::str_of(r, "value_date").map(str::to_string),
        rate: st::str_of(r, "rate").map(str::to_string),
    })
}

fn to_posted_line(r: &Record) -> Result<PostedLine> {
    Ok(PostedLine {
        id: st::id_of(r)?,
        seq: st::int_of(r, "seq").unwrap_or(0),
        account_id: st::uuid_of(r, "account").ok_or_else(sotun_types::Error::internal)?,
        unit_id: st::uuid_of(r, "unit").ok_or_else(sotun_types::Error::internal)?,
        debit_minor: st::minor_checked(r, "debit_minor")?,
        credit_minor: st::minor_checked(r, "credit_minor")?,
        base_debit_minor: st::minor_checked(r, "base_debit_minor")?,
        base_credit_minor: st::minor_checked(r, "base_credit_minor")?,
        party_id: st::uuid_of(r, "party"),
        memo: st::str_of(r, "memo").map(str::to_string),
    })
}

async fn to_posted(ctx: &Ctx, e: &Record, created: bool) -> Result<PostedEntry> {
    let rows = load_lines(ctx, st::id_of(e)?).await?;
    posted_entry(e, &rows, created)
}

fn posted_entry(e: &Record, rows: &[Record], created: bool) -> Result<PostedEntry> {
    let id = st::id_of(e)?;
    let lines = rows
        .iter()
        .map(to_posted_line)
        .collect::<Result<Vec<_>>>()?;
    Ok(PostedEntry {
        id,
        number: st::str_of(e, "number").map(str::to_string),
        date: st::str_of(e, "date").unwrap_or("").to_string(),
        state: st::str_of(e, "state").unwrap_or("").to_string(),
        version: st::version_of(e),
        created,
        lines,
    })
}

fn header_record(h: &Header) -> Record {
    let mut r = st::rec(json!({ "date": h.date }));
    let mut set = |k: &str, v: &Option<String>| {
        if let Some(v) = v {
            r.insert(k.to_string(), Value::String(v.clone()));
        }
    };
    set("number", &h.number);
    set("memo", &h.memo);
    set("source_kind", &h.source_kind);
    set("source_id", &h.source_id);
    set("purpose", &h.purpose);
    set("idem_key", &h.idem_key);
    if let Some(rev) = h.reverses {
        r.insert("reverses".into(), Value::String(rev.to_string()));
    }
    if let Some((unit, d)) = &h.rate {
        r.insert("doc_unit".into(), Value::String(unit.to_string()));
        r.insert("rate".into(), Value::String(d.rate.clone()));
        r.insert("rate_source".into(), Value::String(d.source.clone()));
        if let Some(x) = &d.date {
            r.insert("rate_date".into(), Value::String(x.clone()));
        }
        if let Some(x) = &d.at {
            r.insert("rate_at".into(), Value::String(x.clone()));
        }
    }
    r
}

fn line_record(entry: Uuid, seq: usize, l: &RLine) -> Record {
    let mut r = st::rec(json!({
        "entry": entry.to_string(),
        "seq": seq,
        "account": l.account.to_string(),
        "unit": l.unit.to_string(),
        "debit_minor": l.debit.to_string(),
        "credit_minor": l.credit.to_string(),
        "base_debit_minor": l.base_debit.to_string(),
        "base_credit_minor": l.base_credit.to_string(),
    }));
    if let Some(p) = l.party {
        r.insert("party".into(), Value::String(p.to_string()));
    }
    if let Some(m) = &l.memo {
        r.insert("memo".into(), Value::String(m.clone()));
    }
    if let Some(d) = &l.value_date {
        r.insert("value_date".into(), Value::String(d.clone()));
    }
    if let Some(x) = &l.rate {
        r.insert("rate".into(), Value::String(x.clone()));
    }
    r
}

/// Write (or finish) the entry and flip it to posted.
async fn write_entry(
    ctx: &Ctx,
    h: &Header,
    lines: &[RLine],
    series: Option<&str>,
    hold: bool,
) -> Result<PostedEntry> {
    let base_unit = base_unit_id(ctx).await?;
    verify_rlines(lines, base_unit)?;
    // 1. the header: create it, or reuse what an earlier or parallel attempt left under this key
    let (entry, new) = match st::create(ctx, APP, ENTRY, &header_record(h), &[]).await {
        Ok(e) => (e, true),
        Err(err) if st::is_duplicate(&err) && h.idem_key.is_some() => {
            let k = h.idem_key.as_deref().unwrap_or_default();
            let e = find_by_idem(ctx, k).await?.ok_or(err)?;
            if st::str_of(&e, "state") != Some("draft") {
                return to_posted(ctx, &e, false).await;
            }
            (e, false)
        }
        Err(err) => return Err(err),
    };
    let entry_id = st::id_of(&entry)?;

    // 2. the lines that are not there yet
    // (a header created just now has none: no need to ask)
    let before = if new {
        Vec::new()
    } else {
        load_lines(ctx, entry_id).await?
    };
    let have: std::collections::HashSet<i64> =
        before.iter().filter_map(|r| st::int_of(r, "seq")).collect();
    for (i, l) in lines.iter().enumerate() {
        let seq = i + 1;
        if have.contains(&(seq as i64)) {
            continue;
        }
        match st::create(ctx, APP, LINE, &line_record(entry_id, seq, l), &[]).await {
            Ok(_) => {}
            Err(e) if st::is_duplicate(&e) => {} // a parallel attempt wrote this seq
            Err(e) => return Err(e),
        }
    }

    // 3. the stored lines must be exactly the intended ones (a draft left by an earlier attempt, or
    //    written by a parallel one, is never trusted) and must balance on their own
    let rows = load_lines(ctx, entry_id).await?;
    let stored = rows.iter().map(to_rline).collect::<Result<Vec<_>>>()?;
    if stored != lines {
        return Err(Code::Validation.with(
            "the draft stored under this idempotency key does not match the entry being posted",
            &[("field", "idempotency_key".into())],
        ));
    }
    verify_rlines(&stored, base_unit)?;

    // FLOW-7.4: a held entry stays a draft until an approver flips it
    if hold {
        let fresh = st::get(ctx, APP, ENTRY, entry_id).await?;
        if st::str_of(&fresh, "state") == Some("draft") {
            return posted_entry(&fresh, &rows, new);
        }
        return to_posted(ctx, &fresh, false).await;
    }
    let meta = Meta {
        date: h.date.clone(),
        source_kind: h.source_kind.clone(),
        source_id: h.source_id.clone(),
        purpose: h.purpose.clone(),
        reverses: h.reverses,
    };
    flip(ctx, entry_id, &meta, series, &rows).await
}

struct Meta {
    date: String,
    source_kind: Option<String>,
    source_id: Option<String>,
    purpose: Option<String>,
    reverses: Option<Uuid>,
}

/// Step 4 of posting: flip draft -> posted with one version-checked update.
async fn flip(
    ctx: &Ctx,
    entry_id: Uuid,
    h: &Meta,
    series: Option<&str>,
    rows: &[Record],
) -> Result<PostedEntry> {
    let mut patch = st::rec(json!({ "state": "posted", "posted_at": now_rfc3339() }));
    let fresh = st::get(ctx, APP, ENTRY, entry_id).await?;
    if st::str_of(&fresh, "state") != Some("draft") {
        return to_posted(ctx, &fresh, false).await;
    }
    if let Some(key) = series {
        match crate::numbering::next(ctx, key).await {
            Ok(n) => {
                patch.insert("number".into(), Value::String(n.text));
            }
            // no such series: the entry stays unnumbered
            Err(e) if Code::parse(&e.code) == Some(Code::NotFound) => {}
            Err(e) => return Err(e),
        }
    }
    match st::update(
        ctx,
        APP,
        ENTRY,
        entry_id,
        st::version_of(&fresh),
        &patch,
        ENGINE,
    )
    .await
    {
        Ok(done) => {
            ctx.kernel().emit(
                ctx,
                Event::new(
                    EVENT_POSTED,
                    ctx.principal.tenant_id,
                    json!({
                        "entry_id": entry_id,
                        "date": h.date,
                        "source_kind": h.source_kind,
                        "source_id": h.source_id,
                        "purpose": h.purpose,
                        "reverses": h.reverses,
                    }),
                ),
            );
            // feed the person search order (best effort, rebuildable from the journal)
            let mut used: Vec<Uuid> = rows
                .iter()
                .filter_map(|l| st::str_of(l, "party").and_then(|s| s.parse().ok()))
                .collect();
            used.sort();
            used.dedup();
            if !used.is_empty() {
                let at = st::str_of(&done, "posted_at")
                    .map(str::to_string)
                    .unwrap_or_else(now_rfc3339);
                crate::party_use::touch(ctx, &used, &at).await;
            }
            // the lines of a posted entry are the ones just verified
            posted_entry(&done, rows, true)
        }
        Err(e) if st::is_stale(&e) => {
            let now = st::get(ctx, APP, ENTRY, entry_id).await?;
            if st::str_of(&now, "state") != Some("draft") {
                to_posted(ctx, &now, false).await
            } else {
                Err(e)
            }
        }
        Err(e) => Err(e),
    }
}

/// FLOW-7.4: the state a document takes after its entry was posted: `pending` while the entry is
/// held for approval, `posted` otherwise. Approving the entry flips the document to `posted`.
pub fn doc_state(e: &PostedEntry) -> &'static str {
    if e.state == "draft" {
        "pending"
    } else {
        "posted"
    }
}

/// FLOW-7.4: true when the company requires approval and the caller is not an owner or admin.
/// Reversals and the opening balance are never held.
async fn hold_for_approval(ctx: &Ctx, source_kind: &str) -> Result<bool> {
    if matches!(source_kind, "reversal" | "opening" | "ledger.opening") {
        return Ok(false);
    }
    if is_manager(ctx) {
        return Ok(false);
    }
    let company = st::list(ctx, "setup", "company", None, &[], 1).await?;
    Ok(company
        .first()
        .is_some_and(|c| st::bool_of(c, "approval_required")))
}

/// Approve a held entry: number it, flip it to posted and emit the posted event (FLOW-7.4).
/// Replaying an approved entry returns it unchanged. Errors: `not_found`, `period_closed`.
pub async fn approve(ctx: &Ctx, entry_id: Uuid) -> Result<PostedEntry> {
    let e = st::get(ctx, APP, ENTRY, entry_id).await?;
    if st::str_of(&e, "state") != Some("draft") {
        return to_posted(ctx, &e, false).await;
    }
    let date = st::str_of(&e, "date").unwrap_or("").to_string();
    check_period(ctx, &date, st::str_of(&e, "purpose").unwrap_or(""), false).await?;
    let kind = st::str_of(&e, "source_kind").unwrap_or("").to_string();
    let rows = load_lines(ctx, entry_id).await?;
    let stored = rows.iter().map(to_rline).collect::<Result<Vec<_>>>()?;
    verify_rlines(&stored, base_unit_id(ctx).await?)?;
    let own = st::str_of(&e, "number").is_some_and(|n| !n.trim().is_empty())
        || OWN_NUMBER_SOURCES.contains(&kind.as_str());
    let meta = Meta {
        date,
        source_kind: nonempty(&kind),
        source_id: st::str_of(&e, "source_id").and_then(nonempty),
        purpose: st::str_of(&e, "purpose").and_then(nonempty),
        reverses: st::str_of(&e, "reverses").and_then(|s| s.parse().ok()),
    };
    flip(ctx, entry_id, &meta, (!own).then_some("journal"), &rows).await
}

/// Post an entry. See the module docs for the guarantees.
///
/// Errors: `validation`, `entry_unbalanced`, `period_closed`, `account_not_postable`, `not_found`
/// (unit or account), `stale_version` (lost a race that could not be resolved).
pub async fn post(ctx: &Ctx, d: EntryDraft) -> Result<PostedEntry> {
    post_in(ctx, d, None, false).await
}

/// [`post`], numbering the entry from `series` as the last step: inside a unit of work the series
/// row is locked only for the final write and the commit. A replay takes no number.
pub async fn post_numbered(ctx: &Ctx, d: EntryDraft, series: &str) -> Result<PostedEntry> {
    post_in(ctx, d, Some(series), false).await
}

/// [`post_numbered`] for the closing entry of a fiscal year. It is written after the year's months
/// were closed, so a closed month lets it through; a locked one still refuses.
pub async fn post_year_end(ctx: &Ctx, d: EntryDraft, series: &str) -> Result<PostedEntry> {
    post_in(ctx, d, Some(series), true).await
}

/// Source kinds whose entry is numbered by its own document (invoice, payment, reversal), so the
/// forced journal numbering skips them.
const OWN_NUMBER_SOURCES: [&str; 3] = ["invoice", "money.payment", "reversal"];

async fn post_in(
    ctx: &Ctx,
    d: EntryDraft,
    series: Option<&str>,
    year_end: bool,
) -> Result<PostedEntry> {
    // every other entry is a listed document: number it from the journal series, not editable
    let series = series.or_else(|| {
        let own = d.number.as_deref().is_some_and(|n| !n.trim().is_empty())
            || OWN_NUMBER_SOURCES.contains(&d.source_kind.as_str());
        (!own).then_some("journal")
    });
    let date = check_date(&d.date)?;
    check_lines(&d)?;
    check_rates(&d)?;
    let key = idem_key(&d);
    if let Some(k) = &key {
        // a replay returns the stored entry even if the period was closed since
        if let Some(e) = find_by_idem(ctx, k).await?
            && st::str_of(&e, "state") != Some("draft")
        {
            let stored = to_posted(ctx, &e, false).await?;
            check_replay(&stored, &d)?;
            return Ok(stored);
        }
    }
    check_period(ctx, &date, &d.purpose, year_end).await?;
    check_backdate(ctx, &date, &d.source_kind).await?;
    let lines = resolve(ctx, &d).await?;
    let h = Header {
        number: d.number.clone().and_then(|n| nonempty(&n)),
        date,
        memo: nonempty(&d.memo),
        source_kind: nonempty(&d.source_kind),
        source_id: nonempty(&d.source_id),
        purpose: nonempty(&d.purpose),
        idem_key: key,
        reverses: None,
        rate: match &d.rate {
            Some(dr) => Some((unit_id_of(ctx, &dr.doc_unit).await?, dr.clone())),
            None => None,
        },
    };
    let hold = hold_for_approval(ctx, &d.source_kind).await?;
    let posted = write_entry(ctx, &h, &lines, series, hold).await?;
    if !posted.created {
        // a parallel attempt won the race: it must have posted the same thing
        check_replay(&posted, &d)?;
    }
    Ok(posted)
}

/// A replay under an existing idempotency key must describe the same entry: same date, same line
/// count and the same amounts per line. Anything else is a caller bug, never silently ignored.
fn check_replay(stored: &PostedEntry, d: &EntryDraft) -> Result<()> {
    let same = stored.date == d.date
        && stored.lines.len() == d.lines.len()
        && stored.lines.iter().zip(&d.lines).all(|(s, l)| {
            s.debit_minor == l.debit_minor
                && s.credit_minor == l.credit_minor
                && s.base_debit_minor == l.base_debit_minor
                && s.base_credit_minor == l.base_credit_minor
        });
    if same {
        Ok(())
    } else {
        Err(Code::Validation.with(
            "the idempotency key was already used for a different entry",
            &[("field", "idempotency_key".into())],
        ))
    }
}

/// The refusal for any write that would touch an entry sealed by a closing (data cleanup).
pub fn archived_error() -> sotun_types::Error {
    let msg = "this entry was archived by a closing and is read-only";
    Code::Validation
        .error()
        .detail(msg.to_string())
        .with_errors(vec![sotun_types::FieldError::new(
            "id",
            "gold.closing.archived_readonly",
            msg,
        )])
}

/// Seal a posted entry as archived by a closing: it stays in every balance but can no longer be
/// reversed. Safe to repeat.
pub async fn set_archived(ctx: &Ctx, entry_id: Uuid) -> Result<()> {
    let mut tries = 0;
    loop {
        let cur = st::get(ctx, APP, ENTRY, entry_id).await?;
        if st::bool_of(&cur, "archived") {
            return Ok(());
        }
        let patch = st::rec(json!({ "archived": true }));
        match st::update(
            ctx,
            APP,
            ENTRY,
            entry_id,
            st::version_of(&cur),
            &patch,
            ENGINE,
        )
        .await
        {
            Ok(_) => return Ok(()),
            Err(e) if st::is_stale(&e) && tries < 5 => tries += 1,
            Err(e) => return Err(e),
        }
    }
}

async fn mark_reversed(ctx: &Ctx, entry_id: Uuid) -> Result<()> {
    let mut tries = 0;
    loop {
        let cur = st::get(ctx, APP, ENTRY, entry_id).await?;
        if st::str_of(&cur, "state") == Some("reversed") {
            return Ok(());
        }
        let patch = st::rec(json!({ "state": "reversed" }));
        match st::update(
            ctx,
            APP,
            ENTRY,
            entry_id,
            st::version_of(&cur),
            &patch,
            ENGINE,
        )
        .await
        {
            Ok(_) => return Ok(()),
            Err(e) if st::is_stale(&e) && tries < 5 => tries += 1,
            Err(e) => return Err(e),
        }
    }
}

/// Refuse a held entry (FLOW-7.4): it becomes `rejected` and keeps its lines for the record. It was
/// never in the books, so there is no mirror entry, no number and no period check.
pub async fn reject(ctx: &Ctx, entry_id: Uuid, reason: Option<&str>) -> Result<PostedEntry> {
    let cur = st::get(ctx, APP, ENTRY, entry_id).await?;
    let state = st::str_of(&cur, "state").unwrap_or("").to_string();
    if state != "draft" {
        return Err(Code::BadTransition.with(
            format!("a {state} entry cannot be rejected"),
            &[("from", state), ("to", "rejected".into())],
        ));
    }
    let patch = st::rec(json!({ "state": "rejected", "reject_reason": reason.and_then(nonempty) }));
    // the version check makes a parallel approval and this rejection exclude each other
    let done = st::update(
        ctx,
        APP,
        ENTRY,
        entry_id,
        st::version_of(&cur),
        &patch,
        ENGINE,
    )
    .await?;
    to_posted(ctx, &done, false).await
}

/// Reverse a posted entry on `date`: post the mirror entry, then mark the original `reversed`.
/// An entry still held for approval is rejected instead (see [`reject`]), so voiding a pending
/// document takes the same path as voiding a posted one.
///
/// Any other state is `bad_transition` (params `from`, `to`). Safe to repeat after a crash between
/// the two steps.
pub async fn reverse(
    ctx: &Ctx,
    entry_id: Uuid,
    date: &str,
    memo: Option<&str>,
) -> Result<PostedEntry> {
    let date = check_date(date)?;
    let orig = st::get(ctx, APP, ENTRY, entry_id).await?;
    let state = st::str_of(&orig, "state").unwrap_or("").to_string();
    if state == "draft" {
        return reject(ctx, entry_id, memo).await;
    }
    if state != "posted" {
        return Err(Code::BadTransition.with(
            format!("a {state} entry cannot be reversed"),
            &[("from", state), ("to", "reversed".into())],
        ));
    }
    if st::bool_of(&orig, "archived") {
        return Err(archived_error());
    }
    let key = format!("reverse|{entry_id}");
    if let Some(m) = find_by_idem(ctx, &key).await?
        && st::str_of(&m, "state") == Some("posted")
    {
        // an earlier attempt posted the mirror and died before marking the original
        mark_reversed(ctx, entry_id).await?;
        return to_posted(ctx, &m, false).await;
    }
    check_period(ctx, &date, "reversal", false).await?;
    check_backdate(ctx, &date, "reversal").await?;
    let lines: Vec<RLine> = load_lines(ctx, entry_id)
        .await?
        .iter()
        .map(|r| {
            let l = to_rline(r)?;
            Ok(RLine {
                debit: l.credit,
                credit: l.debit,
                base_debit: l.base_credit,
                base_credit: l.base_debit,
                ..l
            })
        })
        .collect::<Result<_>>()?;
    let label = st::str_of(&orig, "number")
        .map(str::to_string)
        .unwrap_or_else(|| entry_id.to_string());
    let h = Header {
        number: None,
        date,
        memo: Some(
            memo.and_then(nonempty)
                .unwrap_or_else(|| format!("Reversal of {label}")),
        ),
        source_kind: Some("reversal".into()),
        source_id: Some(entry_id.to_string()),
        purpose: Some("reverse".into()),
        idem_key: Some(key),
        reverses: Some(entry_id),
        rate: None,
    };
    let mirror = write_entry(ctx, &h, &lines, None, false).await?;
    mark_reversed(ctx, entry_id).await?;
    Ok(mirror)
}

/// A new company has no chart yet: create a missing system account on first use, in the
/// company base unit (falling back to the line's unit), so the first document can post.
async fn seed_system_account(ctx: &Ctx, k: &str, line_unit: Uuid) -> Result<Record> {
    let not_found = || {
        Code::NotFound.with(
            format!("no account has the system key `{k}`"),
            &[("system_key", k.to_string())],
        )
    };
    let ty = crate::keys::account_type(k).ok_or_else(not_found)?;
    let idx = crate::keys::ALL.iter().position(|x| *x == k).unwrap_or(99);
    let company = st::list(ctx, "setup", "company", None, &[], 1)
        .await
        .ok()
        .and_then(|v| v.into_iter().next());
    let unit = company
        .as_ref()
        .and_then(|c| st::uuid_of(c, "base_unit"))
        .unwrap_or(line_unit);
    let name = company
        .as_ref()
        .and_then(|c| c.get("system_names")?.get(k)?.as_str())
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| crate::keys::default_name(k));
    let rec = json!({ "code": format!("S-{}", 1100 + idx), "name": name, "type": ty,
                      "system_key": k, "unit": unit.to_string(), "active": true });
    match st::create(ctx, APP, "account", &st::rec(rec), &[]).await {
        Ok(r) => Ok(r),
        Err(e) if st::is_duplicate(&e) => {
            st::find_one(ctx, APP, "account", json!({ "system_key": k }))
                .await?
                .ok_or_else(not_found)
        }
        Err(e) => Err(crate::errors::map_store(e)),
    }
}
