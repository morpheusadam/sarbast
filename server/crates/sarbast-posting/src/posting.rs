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
const ENGINE: &[&str] = &["state", "posted_at", "archived"];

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
    let closed = st::find_one(
        ctx,
        APP,
        "period",
        json!({
            "state": "closed",
            "start_date": { "lte": date },
            "end_date": { "gte": date },
        }),
    )
    .await?;
    Ok(closed.map(|p| st::str_of(&p, "code").unwrap_or("").to_string()))
}

async fn check_period(ctx: &Ctx, date: &str) -> Result<()> {
    if let Some(code) = closed_period_code(ctx, date).await? {
        return Err(Code::PeriodClosed.with(
            format!("the period {code} is closed"),
            &[("date", date.to_string()), ("period", code)],
        ));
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
    r
}

/// Write (or finish) the entry and flip it to posted.
async fn write_entry(
    ctx: &Ctx,
    h: &Header,
    lines: &[RLine],
    series: Option<&str>,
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

    // 4. flip draft -> posted with one version-checked update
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
            posted_entry(&done, &rows, true)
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

/// Post an entry. See the module docs for the guarantees.
///
/// Errors: `validation`, `entry_unbalanced`, `period_closed`, `account_not_postable`, `not_found`
/// (unit or account), `stale_version` (lost a race that could not be resolved).
pub async fn post(ctx: &Ctx, d: EntryDraft) -> Result<PostedEntry> {
    post_in(ctx, d, None).await
}

/// [`post`], numbering the entry from `series` as the last step: inside a unit of work the series
/// row is locked only for the final write and the commit. A replay takes no number.
pub async fn post_numbered(ctx: &Ctx, d: EntryDraft, series: &str) -> Result<PostedEntry> {
    post_in(ctx, d, Some(series)).await
}

/// Source kinds whose entry is numbered by its own document (invoice, payment, reversal), so the
/// forced journal numbering skips them.
const OWN_NUMBER_SOURCES: [&str; 3] = ["invoice", "money.payment", "reversal"];

async fn post_in(ctx: &Ctx, d: EntryDraft, series: Option<&str>) -> Result<PostedEntry> {
    // every other entry is a listed document: number it from the journal series, not editable
    let series = series.or_else(|| {
        let own = d.number.as_deref().is_some_and(|n| !n.trim().is_empty())
            || OWN_NUMBER_SOURCES.contains(&d.source_kind.as_str());
        (!own).then_some("journal")
    });
    let date = check_date(&d.date)?;
    check_lines(&d)?;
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
    check_period(ctx, &date).await?;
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
    };
    let posted = write_entry(ctx, &h, &lines, series).await?;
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

/// Reverse a posted entry on `date`: post the mirror entry, then mark the original `reversed`.
///
/// Only a `posted` entry can be reversed; anything else is `bad_transition` (params `from`,
/// `to`). Safe to repeat after a crash between the two steps.
pub async fn reverse(
    ctx: &Ctx,
    entry_id: Uuid,
    date: &str,
    memo: Option<&str>,
) -> Result<PostedEntry> {
    let date = check_date(date)?;
    let orig = st::get(ctx, APP, ENTRY, entry_id).await?;
    let state = st::str_of(&orig, "state").unwrap_or("").to_string();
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
    check_period(ctx, &date).await?;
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
    };
    let mirror = write_entry(ctx, &h, &lines, None).await?;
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
    let unit = st::list(ctx, "setup", "company", None, &[], 1)
        .await
        .ok()
        .and_then(|v| v.into_iter().next())
        .and_then(|c| st::uuid_of(&c, "base_unit"))
        .unwrap_or(line_unit);
    let rec = json!({ "code": format!("S-{}", 1100 + idx), "name": k, "type": ty,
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
