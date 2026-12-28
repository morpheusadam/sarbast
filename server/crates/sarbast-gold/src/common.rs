//! Shared helpers of the gold area: input readers, weights, purity, books and balances.

use std::collections::{BTreeMap, HashMap};

use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use sarbast_posting::errors::{map_store, params_of};
use sarbast_posting::num::round_decimal;
use sarbast_posting::{
    AccountRef, Code, EntryDraft, LineDraft, Mode, div_round, numbering, post, records, sql, st,
};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::{Error, FieldError, Result};
use uuid::Uuid;

use crate::convert;

/// The YAML app that holds the gold models.
pub const APP: &str = "gold";
/// The unit of gold weight in the ledger: milligrams of fine (pure) metal (SB-16).
pub const XAU: &str = "XAU-MG";
/// Milligrams of fine silver.
pub const XAG: &str = "XAG-MG";
/// Milligrams of fine platinum.
pub const XPT: &str = "XPT-MG";
/// The karat whose weight the fixing book and the wholesale balances are told in.
/// The default reference karat; a company may pick another in the gold settings (exam rows 22, 42).
pub const REF_KARAT: i64 = 21;

/// An error with one field issue at `path`; the gold UI adapter lifts the `gold.*` issue code so
/// the screen shows `gold.error.<issue>`.
pub fn field_err(path: &str, issue: &str, msg: &str) -> Error {
    Code::Validation
        .error()
        .detail(msg.to_string())
        .with_errors(vec![FieldError::new(path, issue, msg)])
}

/// True when the error carries this code.
pub fn is_code(e: &Error, c: Code) -> bool {
    e.code.as_str() == c.as_str()
}

/// A trimmed, non-empty string input.
pub fn in_str<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

/// A uuid input (a bad uuid counts as missing).
pub fn in_uuid(v: &Value, k: &str) -> Option<Uuid> {
    in_str(v, k).and_then(|s| Uuid::parse_str(s).ok())
}

/// A decimal given as a string or a number.
pub fn dec_of(v: Option<&Value>) -> Option<Decimal> {
    match v? {
        Value::String(s) => s.trim().parse::<Decimal>().ok(),
        Value::Number(n) => n.to_string().parse::<Decimal>().ok(),
        _ => None,
    }
}

/// A minor-unit amount given as an integer string or number (missing is zero, junk is `None`).
pub fn in_minor(v: &Value, k: &str) -> Option<i128> {
    match v.get(k) {
        None | Some(Value::Null) => Some(0),
        other => dec_of(other)
            .filter(|d| d.fract().is_zero())
            .and_then(|d| d.to_i128()),
    }
}

/// A rate per gram told in minor units, possibly with decimals ("1234.5"): the amount rounded half
/// up (it drives the money) and the exact text when it had decimals. `None` when the key is absent;
/// junk or a value not above zero is a field error (G-B12).
pub fn in_rate_minor(v: &Value, k: &str) -> Result<Option<(i128, Option<String>)>> {
    let bad = || field_err(k, "validation", "the rate must be a number above zero");
    match v.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if s.trim().is_empty() => Ok(None),
        other => {
            let d = dec_of(other).filter(|d| *d > Decimal::ZERO && d.scale() <= 12);
            let d = d.ok_or_else(bad)?;
            let r = round_decimal(d, 0, Mode::HalfUp)
                .to_i128()
                .ok_or_else(bad)?;
            let exact = (!d.fract().is_zero()).then(|| d.normalize().to_string());
            Ok(Some((r, exact)))
        }
    }
}

/// The exact rate text typed in `rate`: absent is `None`, junk is a field error (G-B12).
pub fn in_rate_text(v: &Value) -> Result<Option<String>> {
    match in_str(v, "rate") {
        None => Ok(None),
        Some(r) if sarbast_posting::posting::valid_rate(r) => Ok(Some(r.to_string())),
        Some(_) => Err(field_err(
            "rate",
            "validation",
            "the rate must be a number above zero",
        )),
    }
}

/// An integer input (karat).
pub fn in_int(v: &Value, k: &str) -> Option<i64> {
    dec_of(v.get(k))
        .filter(|d| d.fract().is_zero())
        .and_then(|d| d.to_i64())
}

/// Grams (DecStr) to milligrams, half up.
pub fn mg_of(v: Option<&Value>) -> Option<i128> {
    dec_of(v).and_then(|d| round_decimal(d * Decimal::from(1000), 0, Mode::HalfUp).to_i128())
}

/// Milligrams to grams as DecStr (`"12.5"`).
pub fn grams(mg: i128) -> String {
    Decimal::try_from_i128_with_scale(mg, 3)
        .map(|d| d.normalize().to_string())
        .unwrap_or_else(|_| "0".into())
}

/// Grams of a record field (a `decimal` in grams) as milligrams.
pub fn rec_mg(r: &Record, k: &str) -> i128 {
    mg_of(r.get(k)).unwrap_or(0)
}

/// Value of `weight_mg` grams at `rate` minor per gram, half up.
pub fn metal_value(weight_mg: i128, rate: i128) -> i128 {
    div_round(weight_mg * rate, 1000, Mode::HalfUp)
}

/// Today's date (UTC) as `YYYY-MM-DD`.
pub fn today() -> String {
    time::OffsetDateTime::now_utc().date().to_string()
}

/// A date input checked by the posting kernel (`YYYY-MM-DD`). Missing means today.
pub fn in_date(v: &Value, k: &str) -> Result<String> {
    match in_str(v, k) {
        Some(d) => sarbast_posting::posting::check_date(d)
            .map_err(|_| field_err(k, "validation", "bad date")),
        None => Ok(today()),
    }
}

/// The `{unit, minor}` money value of the UI contract.
pub fn money(unit: &str, minor: i128) -> Value {
    json!({ "unit": unit, "minor": minor.to_string() })
}

/// Parse a SQL sum delivered as text.
pub fn parse_minor(s: &str) -> Result<i128> {
    s.parse::<Decimal>()
        .ok()
        .and_then(|d| d.trunc().to_i128())
        .ok_or_else(Error::internal)
}

/// The company record, if setup has created it.
pub async fn company(ctx: &Ctx) -> Result<Option<Record>> {
    Ok(st::list(ctx, "setup", "company", None, &[], 1)
        .await?
        .into_iter()
        .next())
}

/// The gold settings record (a singleton), if saved.
pub async fn settings_rec(ctx: &Ctx) -> Result<Option<Record>> {
    Ok(st::list(ctx, APP, "settings", None, &[], 1)
        .await?
        .into_iter()
        .next())
}

/// The metal of a voucher or opening line. Gold is told in karats, the others in per mille.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Metal {
    Gold,
    Silver,
    Platinum,
}

impl Metal {
    /// The line's `metal` input; missing means gold.
    pub fn read(v: &Value, path: &str) -> Result<Self> {
        match in_str(v, "metal") {
            None | Some("gold") => Ok(Self::Gold),
            Some("silver") => Ok(Self::Silver),
            Some("platinum") => Ok(Self::Platinum),
            Some(_) => Err(field_err(path, "validation", "gold, silver or platinum")),
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Gold => "gold",
            Self::Silver => "silver",
            Self::Platinum => "platinum",
        }
    }

    /// The ledger unit its fine weight is posted in.
    pub fn unit(self) -> &'static str {
        match self {
            Self::Gold => XAU,
            Self::Silver => XAG,
            Self::Platinum => XPT,
        }
    }

    /// Create the unit on first use (gold's comes with [`ensure_books`]).
    pub async fn ensure_unit(self, ctx: &Ctx) -> Result<()> {
        if self == Self::Gold {
            return Ok(());
        }
        let name = format!("{} (fine mg)", self.name());
        ensure_one(
            ctx,
            "unit",
            json!({ "code": self.unit() }),
            json!({ "code": self.unit(), "name": name, "kind": "commodity", "scale": 0 }),
        )
        .await
        .map(drop)
    }
}

/// The fineness of a silver or platinum line (per mille, one decimal kept) and the fine weight of
/// `weight_mg` at it.
pub fn fine_per_mille(v: &Value, path: &str, weight_mg: i128) -> Result<(String, i128)> {
    let f = dec_of(v.get("fineness"))
        .map(|d| round_decimal(d, 1, Mode::HalfUp))
        .filter(|d| *d >= Decimal::ONE && *d <= Decimal::from(1000))
        .ok_or_else(|| field_err(path, "validation", "fineness is 1 to 1000"))?;
    let tenths = (f * Decimal::from(10)).to_i128().unwrap_or(0);
    Ok((
        f.normalize().to_string(),
        convert::fine_of_even(weight_mg, tenths, 10_000),
    ))
}

/// Purity of each karat in parts of `basis` (SB-16, SB-17).
#[derive(Debug, Clone)]
pub struct Purity {
    pub basis: i128,
    /// The karat every "balance in one karat" report is told in (gold settings `ref_karat`, 21 unless set).
    pub ref_karat: i64,
    /// One mithqal in milligrams: the country profile's `mithqal_grams`, else 4.608 g.
    pub mithqal_mg: i128,
    map: BTreeMap<i64, i128>,
}

impl Purity {
    /// The fallback: karat `k` is `k/24` pure.
    pub fn plain(basis: i128) -> Self {
        Self {
            basis,
            ref_karat: REF_KARAT,
            mithqal_mg: convert::DEFAULT_MITHQAL_MG,
            map: BTreeMap::new(),
        }
    }

    /// Purity of `karat` in parts of the basis.
    pub fn bp(&self, karat: i64) -> i128 {
        self.map
            .get(&karat)
            .copied()
            .unwrap_or_else(|| convert::bp_of_karat(karat, self.basis))
    }

    /// Fine metal of `weight_mg` at `karat` (SB-16 `metal_mg`), formula `gold.fine@2` (half-even,
    /// once per document).
    pub fn fine(&self, weight_mg: i128, karat: i64) -> i128 {
        convert::fine_of_even(weight_mg, self.bp(karat), self.basis)
    }

    /// Fine metal of `weight_mg` at `bp` parts of the basis (an entered fineness), `gold.fine@2`.
    pub fn fine_at_bp(&self, weight_mg: i128, bp: i128) -> i128 {
        convert::fine_of_even(weight_mg, bp, self.basis)
    }

    /// Fine metal told as weight of the reference karat (21k).
    pub fn as_ref_karat(&self, fine_mg: i128) -> i128 {
        convert::weight_of_fine(fine_mg, self.bp(self.ref_karat), self.basis)
    }

    /// Fine metal in a weight of the reference karat.
    pub fn fine_of_ref(&self, ref_mg: i128) -> i128 {
        self.fine(ref_mg, self.ref_karat)
    }

    fn merge(&mut self, v: Option<&Value>) {
        let Some(Value::Object(m)) = v else { return };
        for (k, v) in m {
            if let (Ok(k), Some(bp)) = (k.trim().parse::<i64>(), dec_of(Some(v)))
                && let Some(bp) = bp.trunc().to_i128()
                && bp > 0
                && bp <= self.basis
            {
                self.map.insert(k, bp);
            }
        }
    }
}

/// The purity table: gold settings presets, else the company's country profile
/// (`data.karat_purity_bp`), else `k/24`.
pub async fn purity(ctx: &Ctx) -> Result<Purity> {
    let settings = settings_rec(ctx).await?;
    let basis = settings
        .as_ref()
        .and_then(|s| st::int_of(s, "basis_bp"))
        .filter(|b| *b > 0)
        .map(i128::from)
        .unwrap_or(10_000);
    let mut p = Purity::plain(basis);
    let code = company(ctx)
        .await?
        .and_then(|c| st::str_of(&c, "country_profile").map(str::to_string));
    if let Some(code) = code
        && let Some(cp) =
            st::find_one(ctx, "setup", "country_profile", json!({ "code": code })).await?
    {
        let data = cp.get("data");
        p.merge(data.and_then(|d| d.get("karat_purity_bp")));
        if let Some(mg) = data
            .and_then(|d| dec_of(d.get("mithqal_grams")))
            .and_then(convert::mithqal_mg_of)
        {
            p.mithqal_mg = mg;
        }
    }
    if let Some(s) = &settings {
        p.merge(s.get("karat_purity"));
        if let Some(k) = st::int_of(s, "ref_karat").filter(|k| (1..=24).contains(k)) {
            p.ref_karat = k;
        }
    }
    Ok(p)
}

/// The ledger accounts the gold app seeds (SB-16): key, code, name, type, in metal.
pub const ACCOUNTS: &[(&str, &str, &str, &str, bool)] = &[
    (
        "gold_profit",
        "G-4003",
        "Gold seller profit income",
        "income",
        false,
    ),
    (
        "gold_sales_discount",
        "G-4004",
        "Gold sales discounts",
        "expense",
        false,
    ),
    ("gold_stock", "G-1001", "Gold stock", "asset", true),
    (
        "gold_party",
        "G-1002",
        "Gold due from/to parties",
        "asset",
        true,
    ),
    (
        "gold_cost_of_sales",
        "G-5001",
        "Gold cost of sales (metal)",
        "expense",
        true,
    ),
    (
        "gold_opening",
        "G-3001",
        "Gold opening capital",
        "equity",
        true,
    ),
    (
        "gold_weight_diff",
        "G-5008",
        "Gold weight gain and loss",
        "expense",
        true,
    ),
    ("gold_sales", "G-4001", "Gold sales", "income", false),
    (
        "gold_wage",
        "G-4002",
        "Gold making wage income",
        "income",
        false,
    ),
    (
        "gold_purchases",
        "G-5002",
        "Gold purchases",
        "expense",
        false,
    ),
    (
        "gold_making_cost",
        "G-5003",
        "Gold making cost",
        "expense",
        false,
    ),
    // coins and bars are counted, each in its own unit
    (
        "coin_stock",
        "G-1003",
        "Coins and bars stock",
        "asset",
        true,
    ),
    (
        "coin_party",
        "G-1004",
        "Coins due from/to parties",
        "asset",
        true,
    ),
    // loose stones are weighed in carats, each kind in its own unit
    ("stone_stock", "G-1006", "Loose stone stock", "asset", true),
    (
        "stone_cost",
        "G-5006",
        "Stones sold or used (carats)",
        "expense",
        true,
    ),
    (
        "plating_income",
        "G-4006",
        "Plating income",
        "income",
        false,
    ),
    (
        "plating_cost",
        "G-5007",
        "Plating paid to platers",
        "expense",
        false,
    ),
    // metal out with craftsmen, and what the workshop lost
    (
        "gold_workshop",
        "G-1005",
        "Gold with workshops",
        "asset",
        true,
    ),
    (
        "gold_workshop_loss",
        "G-5005",
        "Gold lost in workshops",
        "expense",
        true,
    ),
    (
        "gold_conversion",
        "G-1007",
        "Gold in conversion",
        "asset",
        true,
    ),
    (
        "coin_cost",
        "G-5004",
        "Coins cost of sales (count)",
        "expense",
        true,
    ),
];

/// Unit codes of the books.
#[derive(Debug, Clone)]
pub struct Books {
    /// Base unit code (e.g. `IQD`).
    pub base: String,
    pub base_id: Uuid,
    pub xau_id: Uuid,
}

/// Make sure the gold unit and accounts exist (idempotent; safe to call per document).
pub async fn ensure_books(ctx: &Ctx) -> Result<Books> {
    let base_id = company(ctx)
        .await?
        .and_then(|c| st::uuid_of(&c, "base_unit"))
        .ok_or_else(|| {
            Code::Validation.with(
                "set the company base unit before gold documents",
                &[("field", "base_unit".into())],
            )
        })?;
    let base_rec = st::get(ctx, "ledger", "unit", base_id).await?;
    let base = st::str_of(&base_rec, "code").unwrap_or("").to_string();
    let xau_id = ensure_one(
        ctx,
        "unit",
        json!({ "code": XAU }),
        json!({ "code": XAU, "name": "Gold (fine mg)", "kind": "commodity", "scale": 0 }),
    )
    .await?;
    // The books' own names (set at setup in the owner's language) win over the English defaults.
    let names = company(ctx)
        .await?
        .and_then(|c| c.get("system_names").cloned());
    for (key, code, name, typ, metal) in ACCOUNTS {
        let unit = if *metal { xau_id } else { base_id };
        let name = names
            .as_ref()
            .and_then(|n| n.get(*key))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|n| !n.is_empty())
            .unwrap_or(name);
        ensure_one(
            ctx,
            "account",
            json!({ "system_key": key }),
            json!({ "code": code, "name": name, "type": typ, "unit": unit.to_string(),
                    "system_key": key, "active": true }),
        )
        .await?;
    }
    Ok(Books {
        base,
        base_id,
        xau_id,
    })
}

/// Find a ledger record by `filter`, else create it (a concurrent duplicate is read back).
async fn ensure_one(ctx: &Ctx, model: &str, filter: Value, rec: Value) -> Result<Uuid> {
    if let Some(r) = st::find_one(ctx, "ledger", model, filter.clone()).await? {
        return st::id_of(&r);
    }
    match st::create(ctx, "ledger", model, &st::rec(rec), &[]).await {
        Ok(r) => st::id_of(&r),
        Err(e) if st::is_duplicate(&e) => match st::find_one(ctx, "ledger", model, filter).await? {
            Some(r) => st::id_of(&r),
            None => Err(sarbast_posting::errors::map_store(e)),
        },
        Err(e) => Err(sarbast_posting::errors::map_store(e)),
    }
}

/// The ledger account id of a system key, if seeded.
pub async fn account_id(ctx: &Ctx, key: &str) -> Result<Option<Uuid>> {
    Ok(
        st::find_one(ctx, "ledger", "account", json!({ "system_key": key }))
            .await?
            .and_then(|r| st::id_of(&r).ok()),
    )
}

/// The unit id of a unit code, if it exists.
pub async fn unit_id(ctx: &Ctx, code: &str) -> Result<Option<Uuid>> {
    Ok(st::find_one(ctx, "ledger", "unit", json!({ "code": code }))
        .await?
        .and_then(|r| st::id_of(&r).ok()))
}

/// Balance (debit minus credit) of an account in one unit over counted entries, optionally for
/// one party.
pub async fn balance(ctx: &Ctx, account: Uuid, unit: Uuid, party: Option<Uuid>) -> Result<i128> {
    let mut tx = sql::read_tx(ctx).await?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let party_rule = if party.is_some() {
        " and l.party = $3"
    } else {
        ""
    };
    let q = format!(
        "select coalesce(sum(l.debit_minor - l.credit_minor), 0)::text as b \
         from {l} l join {e} e on e.id = l.entry \
         where l.account = $1 and l.unit = $2 and e.state in {}{party_rule}",
        sql::COUNTED_STATES
    );
    let mut query = sqlx::query(sqlx::AssertSqlSafe(q)).bind(account).bind(unit);
    if let Some(p) = party {
        query = query.bind(p);
    }
    let row = query.fetch_one(tx.conn()).await?;
    let s: String = sqlx::Row::try_get(&row, "b")?;
    tx.commit().await?;
    parse_minor(&s)
}

/// Balance of a system-key account (zero when it or the unit is not seeded yet).
pub async fn key_balance(ctx: &Ctx, key: &str, unit: &str, party: Option<Uuid>) -> Result<i128> {
    match (account_id(ctx, key).await?, unit_id(ctx, unit).await?) {
        (Some(a), Some(u)) => balance(ctx, a, u, party).await,
        _ => Ok(0),
    }
}

/// Whether the company lets stock go below zero (`allow_negative_stock`, PAR-20; no company or
/// no flag means no). Read the way core stock does, so gold follows the same switch.
pub async fn negative_stock_allowed(ctx: &Ctx) -> Result<bool> {
    Ok(company(ctx)
        .await?
        .is_some_and(|c| st::bool_of(&c, "allow_negative_stock")))
}

/// The guard every gold-out path calls before it posts (A2-GOLD-2): with `allow_negative_stock`
/// off, the fine metal leaving the shop stock (credits less debits on the party-less
/// `gold_stock` lines, per metal) must not exceed what is in stock. One `gold.stock.negative`
/// validation error at `path`; nothing has posted yet. Setting on: no check.
pub async fn check_stock_out(ctx: &Ctx, path: &str, lines: &[LineDraft]) -> Result<()> {
    let mut out: BTreeMap<&str, i128> = BTreeMap::new();
    for l in lines {
        if l.party_id.is_none() && l.account == AccountRef::key("gold_stock") {
            *out.entry(l.unit_code.as_str()).or_default() += l.credit_minor - l.debit_minor;
        }
    }
    out.retain(|_, n| *n > 0);
    if out.is_empty() || negative_stock_allowed(ctx).await? {
        return Ok(());
    }
    for (unit, n) in out {
        if key_balance(ctx, "gold_stock", unit, None).await? < n {
            return Err(field_err(
                path,
                "gold.stock.negative",
                "not enough in stock for this",
            ));
        }
    }
    Ok(())
}

/// Per-party balance of an account in one unit: (party, balance, first date, last date).
pub async fn party_balances(
    ctx: &Ctx,
    account: Uuid,
    unit: Uuid,
) -> Result<Vec<(Uuid, i128, String, String)>> {
    let mut tx = sql::read_tx(ctx).await?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select l.party as p, coalesce(sum(l.debit_minor - l.credit_minor), 0)::text as b, \
                min(e.date)::text as d0, max(e.date)::text as d1 \
         from {l} l join {e} e on e.id = l.entry \
         where l.account = $1 and l.unit = $2 and l.party is not null and e.state in {} \
         group by l.party",
        sql::COUNTED_STATES
    )))
    .bind(account)
    .bind(unit)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let p: Uuid = sqlx::Row::try_get(&r, "p")?;
        let b: String = sqlx::Row::try_get(&r, "b")?;
        let d0: Option<String> = sqlx::Row::try_get(&r, "d0")?;
        let d1: Option<String> = sqlx::Row::try_get(&r, "d1")?;
        out.push((
            p,
            parse_minor(&b)?,
            d0.unwrap_or_default(),
            d1.unwrap_or_default(),
        ));
    }
    Ok(out)
}

/// Party names by id.
pub async fn party_names(ctx: &Ctx, ids: &[Uuid]) -> Result<HashMap<Uuid, String>> {
    let mut out = HashMap::new();
    for r in party_records(ctx, ids).await? {
        out.insert(
            st::id_of(&r)?,
            st::str_of(&r, "name").unwrap_or("").to_string(),
        );
    }
    Ok(out)
}

/// The party records of `ids`, each once. The store takes at most 500 values per `in` filter, so a
/// long list (a report over thousands of vouchers) is asked for in chunks.
pub async fn party_records(ctx: &Ctx, ids: &[Uuid]) -> Result<Vec<Record>> {
    let mut uniq: Vec<Uuid> = ids.to_vec();
    uniq.sort_unstable();
    uniq.dedup();
    let mut out = Vec::new();
    for chunk in uniq.chunks(400) {
        let list: Vec<String> = chunk.iter().map(Uuid::to_string).collect();
        out.extend(
            st::list_all(
                ctx,
                "party",
                "party",
                Some(json!({ "id": { "in": list } })),
                &[],
            )
            .await?,
        );
    }
    Ok(out)
}

/// A party that must exist; missing or unknown is `issue` at `path`.
pub async fn party(ctx: &Ctx, id: Option<Uuid>, path: &str, issue: &str) -> Result<Record> {
    let missing = || field_err(path, issue, "choose a party");
    let id = id.ok_or_else(missing)?;
    match st::get(ctx, "party", "party", id).await {
        Ok(r) => Ok(r),
        Err(e) if is_code(&e, Code::NotFound) => Err(missing()),
        Err(e) => Err(e),
    }
}

/// Take the next number of `key`, falling back to `fallback` when `key` has no series.
pub async fn next_number(ctx: &Ctx, key: &str, fallback: &str) -> Result<String> {
    match numbering::next(ctx, key).await {
        Ok(n) => Ok(n.text),
        Err(e)
            if is_code(&e, Code::NotFound) && params_of(&e).iter().any(|(k, _)| k == "series") =>
        {
            Ok(numbering::next(ctx, fallback).await?.text)
        }
        Err(e) => Err(e),
    }
}

/// A record created earlier under the caller's idempotency key, if any.
pub async fn replay(ctx: &Ctx, m: &str) -> Result<Option<Record>> {
    let Some(key) = ctx.idempotency_key.as_deref() else {
        return Ok(None);
    };
    st::find_one(ctx, APP, m, json!({ "idem_key": key, "state": "posted" })).await
}

/// The gold documents that post to the ledger; `state` and `journal_entry` are written only by Rust.
pub const SALE: records::Model = records::Model {
    app: APP,
    model: "sale",
    engine_fields: &["state", "formula_version", "journal_entry"],
};
pub const FIXING: records::Model = records::Model {
    app: APP,
    model: "fixing",
    engine_fields: &["state", "formula_version", "journal_entry"],
};
pub const INTAKE: records::Model = records::Model {
    app: APP,
    model: "intake",
    engine_fields: &["state", "formula_version", "journal_entry"],
};
pub const VOUCHER: records::Model = records::Model {
    app: APP,
    model: "voucher",
    engine_fields: &["state", "formula_version", "journal_entry", "archived"],
};
pub const CONVERSION: records::Model = records::Model {
    app: APP,
    model: "conversion",
    engine_fields: &["state", "formula_version", "journal_entry"],
};
pub const ASSAY: records::Model = records::Model {
    app: APP,
    model: "assay",
    engine_fields: &[
        "state",
        "formula_version",
        "journal_entry",
        "result_entry",
        "fee_entry",
    ],
};
pub const COIN_MOVE: records::Model = records::Model {
    app: APP,
    model: "coin_move",
    engine_fields: &["state", "formula_version", "journal_entry"],
};
pub const STONE_MOVE: records::Model = records::Model {
    app: APP,
    model: "stone_move",
    engine_fields: &["state", "formula_version", "journal_entry"],
};
pub const PLATING_MOVE: records::Model = records::Model {
    app: APP,
    model: "plating_move",
    engine_fields: &["state", "formula_version", "journal_entry"],
};
pub const WORKSHOP_MOVE: records::Model = records::Model {
    app: APP,
    model: "workshop_move",
    engine_fields: &["state", "formula_version", "journal_entry"],
};
pub const WHOLESALE: records::Model = records::Model {
    app: APP,
    model: "wholesale_tx",
    engine_fields: &["state", "formula_version", "journal_entry"],
};

/// The company base unit code (empty before setup).
pub async fn base_code(ctx: &Ctx) -> Result<String> {
    let Some(id) = company(ctx)
        .await?
        .and_then(|c| st::uuid_of(&c, "base_unit"))
    else {
        return Ok(String::new());
    };
    Ok(st::get(ctx, "ledger", "unit", id)
        .await
        .ok()
        .and_then(|r| st::str_of(&r, "code").map(str::to_string))
        .unwrap_or_default())
}

/// Create a gold document as a draft, number it, post its entry and mark it posted. A failed
/// numbering or posting removes the draft.
#[allow(clippy::too_many_arguments)]
pub async fn post_doc(
    ctx: &Ctx,
    m: &records::Model,
    rec: Value,
    series: &str,
    fallback: &str,
    date: &str,
    memo: String,
    lines: Vec<LineDraft>,
) -> Result<Value> {
    post_doc_rated(ctx, m, rec, series, fallback, date, memo, lines, None).await
}

/// [`post_doc`] with the header rate of a document told in a foreign currency.
#[allow(clippy::too_many_arguments)]
pub async fn post_doc_rated(
    ctx: &Ctx,
    m: &records::Model,
    mut rec: Value,
    series: &str,
    fallback: &str,
    date: &str,
    memo: String,
    lines: Vec<LineDraft>,
    rate: Option<sarbast_posting::DocRate>,
) -> Result<Value> {
    if let (Some(o), Some(k)) = (rec.as_object_mut(), ctx.idempotency_key.as_deref()) {
        o.insert("idem_key".into(), json!(k));
    }
    crate::formula::stamp(&mut rec);
    let r = records::create(ctx, m, st::rec(rec))
        .await
        .map_err(map_store)?;
    let id = st::id_of(&r)?;
    let number = match next_number(ctx, series, fallback).await {
        Ok(n) => n,
        Err(e) => {
            discard(ctx, m.model, &r).await;
            return Err(e);
        }
    };
    let posted = post(
        ctx,
        EntryDraft {
            date: date.to_string(),
            memo,
            source_kind: format!("gold.{}", m.model),
            source_id: id.to_string(),
            purpose: m.model.to_string(),
            number: Some(number.clone()),
            lines,
            rate,
        },
    )
    .await;
    let entry = match posted {
        Ok(p) => p,
        Err(e) => {
            discard(ctx, m.model, &r).await;
            return Err(e);
        }
    };
    records::update(
        ctx,
        m,
        id,
        st::version_of(&r),
        st::rec(
            json!({ "number": number, "state": "posted", "journal_entry": entry.id.to_string() }),
        ),
    )
    .await
    .map_err(map_store)?;
    Ok(json!({ "id": id, "number": number }))
}

/// The VAT rate of the company's profile, or zero when the caller marks the document exempt.
pub async fn rate_unless_exempt(ctx: &Ctx, input: &Value) -> Result<rust_decimal::Decimal> {
    if input.get("tax_exempt").and_then(Value::as_bool) == Some(true) {
        return Ok(rust_decimal::Decimal::ZERO);
    }
    sarbast_posting::tax::tax_rate(ctx).await
}

/// Best-effort removal of a draft record whose posting failed (it never reached the ledger).
pub async fn discard(ctx: &Ctx, m: &str, r: &Record) {
    let (Ok(id), Ok(store)) = (st::id_of(r), st::store(ctx)) else {
        return;
    };
    let _ = store
        .delete(
            &ctx.principal,
            &st::model(APP, m),
            id,
            st::version_of(r),
            &st::access(ctx, &[]),
        )
        .await;
}

/// A money amount told in a chosen currency, frozen once to its base value (G-A26/A36/A37).
/// `unit_id` / `unit` name the currency (absent: the base unit); the FX rate rides in `fx_rate`
/// (kept apart from `rate`, which on a gold document is the price per gram), with `rate_source`
/// (manual, table, market), `rate_at`, `accept_stale` and a typed `base_minor`.
pub struct Priced {
    pub unit_id: Uuid,
    pub code: String,
    /// The base value of the amount it was frozen for (equal to the amount in the base unit).
    pub base_minor: i128,
    pub doc_rate: Option<sarbast_posting::DocRate>,
    /// `base`, `manual`, `table`, `er_api` or `iran_market`.
    pub source: String,
    pub rate_date: Option<String>,
    pub stale: bool,
    /// Base-per-unit rate text, when one was used.
    pub rate: Option<String>,
}

/// The currency a document is told in: `unit_id`, else the `unit` code, else the base unit.
pub async fn pick_unit(ctx: &Ctx, input: &Value, books: &Books) -> Result<(Uuid, String)> {
    match (in_uuid(input, "unit_id"), in_str(input, "unit")) {
        (Some(u), _) => {
            let rec = st::get(ctx, "ledger", "unit", u).await?;
            Ok((u, st::str_of(&rec, "code").unwrap_or("").to_string()))
        }
        (None, Some(code)) if !code.is_empty() => {
            let code = code.to_uppercase();
            let id = unit_id(ctx, &code)
                .await?
                .ok_or_else(|| field_err("unit", "validation", "unknown currency"))?;
            Ok((id, code))
        }
        _ => Ok((books.base_id, books.base.clone())),
    }
}

/// Freeze `amount` (minor units of `unit`) to base with the document's rate fields.
pub async fn freeze_amount(
    ctx: &Ctx,
    input: &Value,
    books: &Books,
    unit: (Uuid, String),
    amount: i128,
    date: &str,
) -> Result<Priced> {
    let (uid, code) = unit;
    let q = json!({
        "date": date, "base_minor": input.get("base_minor"),
        "rate": input.get("fx_rate"), "rate_source": input.get("rate_source"),
        "rate_at": input.get("rate_at"), "rate_side": input.get("rate_side"),
        "accept_stale": input.get("accept_stale"),
    });
    let fz =
        sarbast_money::rates::resolve(ctx, &q, uid, &code, Some(books.base_id), amount).await?;
    Ok(Priced {
        unit_id: uid,
        base_minor: fz.base_minor,
        doc_rate: fz.doc_rate(&code),
        source: fz.source.clone(),
        rate_date: fz.rate_date.clone(),
        stale: fz.stale,
        rate: fz.rate.map(sarbast_posting::fx::rate_text),
        code,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grams_round_trip() {
        assert_eq!(mg_of(Some(&json!("12.5"))), Some(12_500));
        assert_eq!(mg_of(Some(&json!("0.0005"))), Some(1));
        assert_eq!(grams(12_500), "12.5");
        assert_eq!(grams(-1_250), "-1.25");
        assert_eq!(grams(0), "0");
    }

    #[test]
    fn purity_defaults_follow_karat_over_24() {
        let p = Purity::plain(10_000);
        assert_eq!(p.bp(24), 10_000);
        assert_eq!(p.bp(22), 9_167);
        assert_eq!(p.bp(21), 8_750);
        assert_eq!(p.bp(18), 7_500);
        // 10 g of 18k = 7.5 g fine = 8.571 g of 21k
        let fine = p.fine(10_000, 18);
        assert_eq!(fine, 7_500);
        assert_eq!(p.as_ref_karat(fine), 8_571);
        assert_eq!(metal_value(10_000, 95_000), 950_000);
    }

    #[test]
    fn presets_override_the_formula() {
        let mut p = Purity::plain(10_000);
        p.merge(Some(
            &json!({ "21": 8750, "18": "7400", "x": 1, "22": 20000 }),
        ));
        assert_eq!(p.bp(18), 7_400);
        assert_eq!(p.bp(22), 9_167);
    }
}
