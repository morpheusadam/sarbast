//! First-run setup (`sb_setup.setup.complete`) and settings (`sb_setup.settings.get`,
//! `sb_setup.settings.save`).
//!
//! The company is the single `setup.company` row. The country profile is stored as
//! `setup.country_profile` (code = preset, `data` = the profile as the UI sent it); its currency
//! becomes the company base unit and its rounding the company cash rounding step. Numbering rules
//! are `setup.number_series` rows keyed by document type. Users and devices come from the engine
//! (`sotun.member.*`, `sotun.device.list`). Saving a user turns that member on or off; roles are
//! read-only here. Devices are the caller's own login sessions.

use std::collections::HashMap;
use std::path::PathBuf;
use std::str::FromStr;

use rust_decimal::Decimal;
use serde_json::{Map, Value, json};
use sotun_files::FileService;
use sotun_kernel::Ctx;
use sotun_store::names::schema_name;
use sotun_types::Result;
use uuid::Uuid;

use sarbast_posting::{Code, st};
use sotun_store::Record;

use crate::util::{self, invalid, text};

/// Document types of the numbering rules, with the series key and default prefix of each.
pub const DOC_TYPES: [(&str, &str); 6] = [
    ("sale", "S-"),
    ("purchase", "P-"),
    ("receipt", "R-"),
    ("payment", "PY-"),
    ("transfer", "T-"),
    ("journal", "J-"),
];
/// Default zero padding of a new series.
pub const DEFAULT_PADDING: i64 = 6;
/// Default number of days backups are kept.
pub const DEFAULT_KEEP_DAYS: i64 = 30;
/// Default number of automatic backup files kept.
pub const DEFAULT_KEEP_COUNT: i64 = 7;
/// Default hours between automatic backups (24 = one file a day).
pub const DEFAULT_INTERVAL_HOURS: i64 = 24;
/// The word typed to confirm a restore.
pub const RESTORE_WORD: &str = "RESTORE";

const PRESETS: [&str; 3] = ["krg", "iran", "custom"];
/// Company text fields the UI edits, with their maximum length.
const COMPANY_FIELDS: [(&str, usize); 6] = [
    ("name", 200),
    ("legal_name", 200),
    ("tax_id", 60),
    ("phone", 40),
    ("address", 300),
    ("city", 100),
];
/// Paper layouts of invoices and receipts; `80mm` is a thermal roll.
const PAPERS: [&str; 3] = ["A4", "A5", "80mm"];
/// Print switches and their defaults.
const PRINT_FLAGS: [(&str, bool); 20] = [
    ("auto_print", false),
    ("auto_print_invoices", true),
    ("auto_print_receipts", true),
    ("show_balance", false),
    ("show_notes", true),
    ("show_reference", true),
    ("show_signatures", true),
    ("show_tax_id", true),
    // the parts of the Sales & Inventory papers
    ("show_logo", true),
    ("show_stamp", true),
    ("show_phone", true),
    ("show_address", true),
    ("show_buyer_contact", true),
    ("show_item_code", true),
    ("show_unit", true),
    ("show_discount", true),
    ("show_tax", true),
    ("show_words", true),
    ("show_payments", true),
    ("show_page_numbers", true),
];
/// Free text printed on every page, with its maximum length.
const PRINT_TEXTS: [(&str, usize); 3] = [("header_note", 200), ("footer_note", 2000), ("lock", 64)];
/// Currencies with two decimal places; every other new currency unit gets scale 0.
pub(crate) const SCALE_2: [&str; 5] = ["USD", "EUR", "GBP", "TRY", "AED"];

/// Find the row matching `filter` and patch it, or create it from `filter` + `fields`.
async fn upsert(ctx: &Ctx, app: &str, m: &str, filter: Value, fields: Value) -> Result<Record> {
    match st::find_one(ctx, app, m, filter.clone()).await? {
        Some(r) => {
            st::update(
                ctx,
                app,
                m,
                st::id_of(&r)?,
                st::version_of(&r),
                &st::rec(fields),
                &[],
            )
            .await
        }
        None => {
            let mut all = st::rec(filter);
            all.extend(st::rec(fields));
            st::create(ctx, app, m, &all, &[]).await
        }
    }
}

/// Validated company fields from the UI's `Company` object.
fn company_fields(c: &Map<String, Value>) -> Result<Map<String, Value>> {
    let mut out = Map::new();
    for (key, max) in COMPANY_FIELDS {
        let v = text(c, key);
        if v.chars().count() > max {
            return Err(invalid(
                key,
                format!("`{key}` is longer than {max} characters"),
            ));
        }
        out.insert(key.into(), Value::String(v));
    }
    if out["name"].as_str().unwrap_or("").is_empty() {
        return Err(invalid("name", "the company name is required"));
    }
    if let Some(v) = c.get("seller_required").and_then(Value::as_bool) {
        out.insert("seller_required".into(), Value::Bool(v));
    }
    if let Some(v) = c.get("allow_negative_stock").and_then(Value::as_bool) {
        out.insert("allow_negative_stock".into(), Value::Bool(v));
    }
    if let Some(v) = c.get("approval_required").and_then(Value::as_bool) {
        out.insert("approval_required".into(), Value::Bool(v));
    }
    // null or an empty text removes the limit
    if let Some(v) = c.get("backdate_days") {
        let days = match v {
            Value::Null => None,
            Value::String(s) if s.trim().is_empty() => None,
            Value::String(s) => Some(s.trim().parse::<u32>().unwrap_or(u32::MAX)),
            v => Some(
                v.as_u64()
                    .and_then(|n| u32::try_from(n).ok())
                    .unwrap_or(u32::MAX),
            ),
        };
        if days.is_some_and(|d| d > 3650) {
            return Err(invalid(
                "backdate_days",
                "a whole number of days, 0 to 3650",
            ));
        }
        out.insert(
            "backdate_days".into(),
            days.map_or(Value::Null, |d| Value::String(d.to_string())),
        );
    }
    if let Some(v) = c.get("archived").and_then(Value::as_bool) {
        out.insert("archived".into(), Value::Bool(v));
    }
    optional_company_texts(c, &mut out)?;
    Ok(out)
}

/// Company texts that only count when the caller sent them, so `complete()` and old clients leave them alone.
fn optional_company_texts(c: &Map<String, Value>, out: &mut Map<String, Value>) -> Result<()> {
    for (key, max) in [
        ("fiscal_year_start", 5),
        ("default_cash_box", 60),
        ("registration_number", 60),
        ("email", 200),
        ("website", 200),
        ("brand_color", 7),
        ("default_doc_currency", 20),
        ("live_rates", 8000),
    ] {
        if !c.contains_key(key) {
            continue;
        }
        let v = text(c, key);
        if v.chars().count() > max {
            return Err(invalid(
                key,
                format!("`{key}` is longer than {max} characters"),
            ));
        }
        if key == "fiscal_year_start" && !v.is_empty() && !valid_month_day(&v) {
            return Err(invalid(
                key,
                "the fiscal year start must be a month and day as MM-DD",
            ));
        }
        if key == "email" && !valid_email(&v) {
            return Err(invalid(key, "this is not an e-mail address"));
        }
        if key == "website" && !valid_website(&v) {
            return Err(invalid(key, "this is not a web address"));
        }
        if key == "brand_color" && !valid_color(&v) {
            return Err(invalid(key, "the colour is written as #rrggbb"));
        }
        if key == "default_doc_currency" && !v.chars().all(|ch| ch.is_ascii_alphanumeric()) {
            return Err(invalid(key, "a currency code is letters and digits only"));
        }
        if key == "live_rates"
            && !v.is_empty()
            && !serde_json::from_str::<Value>(&v).is_ok_and(|j| j.is_array())
        {
            return Err(invalid(key, "the live rate list must be a JSON list"));
        }
        out.insert(key.into(), Value::String(v));
    }
    Ok(())
}

/// Empty, or `name@domain.tld` without spaces.
pub fn valid_email(s: &str) -> bool {
    s.is_empty()
        || (!s.contains(char::is_whitespace)
            && s.split_once('@')
                .is_some_and(|(name, host)| !name.is_empty() && valid_host(host)))
}

/// Empty, or a web address with a dotted host; `http(s)://` may be left out.
pub fn valid_website(s: &str) -> bool {
    if s.is_empty() {
        return true;
    }
    let rest = match s.split_once("://") {
        Some((scheme, rest)) if ["http", "https"].contains(&scheme) => rest,
        Some(_) => return false,
        None => s,
    };
    !s.contains(char::is_whitespace) && valid_host(rest.split(['/', '?', '#']).next().unwrap_or(""))
}

fn valid_host(h: &str) -> bool {
    let h = h.split_once(':').map_or(h, |(host, _)| host);
    h.contains('.')
        && h.split('.')
            .all(|p| !p.is_empty() && p.chars().all(|c| c.is_alphanumeric() || c == '-'))
}

/// Empty, or `#rrggbb`.
pub fn valid_color(s: &str) -> bool {
    s.is_empty()
        || s.strip_prefix('#')
            .is_some_and(|h| h.len() == 6 && h.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// `MM-DD` naming a real day of a leap year (29 February is allowed).
fn valid_month_day(s: &str) -> bool {
    let Some((m, d)) = s.split_once('-') else {
        return false;
    };
    let (Ok(m), Ok(d)) = (m.parse::<u32>(), d.parse::<u32>()) else {
        return false;
    };
    if m.to_string().len() > 2 || m == 0 || m > 12 || s.len() != 5 {
        return false;
    }
    let days = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][(m - 1) as usize];
    (1..=days).contains(&d)
}

/// The print settings with every key present; unknown or wrong values fall back to the default.
fn print_settings(stored: Option<&Value>) -> Value {
    let get = |k: &str| stored.and_then(|v| v.get(k));
    let paper = get("paper")
        .and_then(Value::as_str)
        .filter(|p| PAPERS.contains(p))
        .unwrap_or("A4");
    let copies = get("copies")
        .and_then(Value::as_i64)
        .filter(|n| (1..=5).contains(n))
        .unwrap_or(1);
    let mut out = Map::new();
    out.insert("paper".into(), json!(paper));
    out.insert("copies".into(), json!(copies));
    for (key, default) in PRINT_FLAGS {
        let v = get(key).and_then(Value::as_bool).unwrap_or(default);
        out.insert(key.into(), Value::Bool(v));
    }
    for (key, _) in PRINT_TEXTS {
        let v = get(key).and_then(Value::as_str).unwrap_or("");
        out.insert(key.into(), json!(v));
    }
    Value::Object(out)
}

/// Validated print settings from the UI's object.
fn valid_print_settings(p: &Map<String, Value>) -> Result<Value> {
    one_of(p, "paper", &PAPERS, "A4")?;
    if !(1..=5).contains(&util::int(p, "copies").unwrap_or(1)) {
        return Err(invalid("copies", "`copies` must be between 1 and 5"));
    }
    for (key, max) in PRINT_TEXTS {
        if text(p, key).chars().count() > max {
            return Err(invalid(
                key,
                format!("`{key}` is longer than {max} characters"),
            ));
        }
    }
    Ok(print_settings(Some(&Value::Object(p.clone()))))
}

/// Company column sets (TP-054): list name -> hidden column ids, kept small and plain.
fn valid_column_sets(wrap: &Value) -> Result<Value> {
    let sets = util::object(wrap, "value")?;
    if sets.len() > 100 {
        return Err(invalid("columns", "at most 100 lists"));
    }
    let mut out = Map::new();
    for (list, ids) in sets {
        let ids = ids
            .as_array()
            .ok_or_else(|| invalid("columns", "each list needs an array of column ids"))?;
        if list.is_empty() || list.chars().count() > 60 || ids.len() > 80 {
            return Err(invalid("columns", "list name or column count out of range"));
        }
        let mut hidden = Vec::new();
        for id in ids {
            let id = id
                .as_str()
                .filter(|s| !s.is_empty() && s.chars().count() <= 60)
                .ok_or_else(|| invalid("columns", "a column id must be 1 to 60 characters"))?;
            hidden.push(json!(id));
        }
        out.insert(list.clone(), Value::Array(hidden));
    }
    Ok(Value::Object(out))
}
/// Patch the company row, or create it (which needs `name` in `fields`).
async fn upsert_company(ctx: &Ctx, fields: Map<String, Value>) -> Result<()> {
    match util::company(ctx).await? {
        Some(c) => {
            // Only the keys whose value differs are written; nothing changed = no write at all.
            let fields: Map<String, Value> = fields
                .into_iter()
                .filter(|(k, v)| c.get(k) != Some(v))
                .collect();
            if fields.is_empty() {
                return Ok(());
            }
            st::update(
                ctx,
                "setup",
                "company",
                st::id_of(&c)?,
                st::version_of(&c),
                &fields,
                &[],
            )
            .await?;
        }
        None => {
            // A tenant that skipped the setup wizard still gets a company on its first
            // save; the placeholder name is edited on the Company screen.
            let mut fields = fields;
            fields
                .entry("name")
                .or_insert_with(|| Value::String("My company".into()));
            st::create(ctx, "setup", "company", &fields, &[]).await?;
        }
    }
    Ok(())
}

/// The ledger unit of currency `code`, created when missing.
async fn ensure_currency(ctx: &Ctx, code: &str) -> Result<Uuid> {
    if let Some(u) = st::find_one(ctx, "ledger", "unit", json!({ "code": code })).await? {
        return st::id_of(&u);
    }
    let scale = if SCALE_2.contains(&code) { 2 } else { 0 };
    let r = st::create(
        ctx,
        "ledger",
        "unit",
        &st::rec(json!({ "code": code, "name": code, "kind": "currency", "scale": scale })),
        &[],
    )
    .await?;
    st::id_of(&r)
}

fn decimal_field(p: &Map<String, Value>, key: &str, default: &str) -> Result<Decimal> {
    let raw = text(p, key);
    let raw = if raw.is_empty() {
        default.to_string()
    } else {
        raw
    };
    Decimal::from_str(&raw).map_err(|_| invalid(key, format!("`{key}` must be a number")))
}

fn one_of(p: &Map<String, Value>, key: &str, allowed: &[&str], default: &str) -> Result<String> {
    let v = text(p, key);
    let v = if v.is_empty() { default.to_string() } else { v };
    if allowed.contains(&v.as_str()) {
        Ok(v)
    } else {
        Err(invalid(
            key,
            format!("`{key}` must be one of {}", allowed.join(", ")),
        ))
    }
}

/// Validate and store a country profile; returns the company fields it sets (base unit,
/// country profile code, cash rounding step).
/// A shop's base currency is fixed by its first journal entry: every base amount of the books is
/// told in it and nothing is ever converted.
async fn base_currency_locked(ctx: &Ctx) -> Result<bool> {
    Ok(
        sarbast_posting::modules::edition_profile(ctx).await? == "inventory"
            && !st::list(ctx, "ledger", "journal_entry", None, &[], 1)
                .await?
                .is_empty(),
    )
}

async fn apply_profile(ctx: &Ctx, p: &Map<String, Value>) -> Result<Map<String, Value>> {
    let preset = one_of(p, "preset", &PRESETS, "")?;
    let currency = text(p, "currency").to_uppercase();
    if currency.is_empty()
        || currency.len() > 20
        || !currency.chars().all(|c| c.is_ascii_alphanumeric())
    {
        return Err(invalid(
            "currency",
            "`currency` must be a unit code such as IQD",
        ));
    }
    let second = text(p, "second_currency").to_uppercase();
    if second.len() > 20 || !second.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err(invalid(
            "second_currency",
            "`second_currency` must be a unit code",
        ));
    }
    let calendar = one_of(p, "calendar", &["gregorian", "jalali"], "gregorian")?;
    let weight_unit = one_of(p, "weight_unit", &["gram", "mithqal"], "gram")?;
    let mithqal = decimal_field(p, "mithqal_grams", "4.608")?;
    if mithqal <= Decimal::ZERO {
        return Err(invalid(
            "mithqal_grams",
            "`mithqal_grams` must be above zero",
        ));
    }
    let rounding = sarbast_ledger::util::parse_minor(p.get("rounding_minor"), "rounding_minor")?;
    if rounding < 0 {
        return Err(invalid(
            "rounding_minor",
            "`rounding_minor` cannot be negative",
        ));
    }
    let tax = decimal_field(p, "tax_rate_pct", "0")?;
    if tax < Decimal::ZERO || tax > Decimal::from(100) {
        return Err(invalid(
            "tax_rate_pct",
            "`tax_rate_pct` must be between 0 and 100",
        ));
    }

    // the client sends its zone; without one the preset's own applies
    let zone = match text(p, "time_zone") {
        z if z.is_empty() => sarbast_posting::clock::preset_zone(&preset).to_string(),
        z if sarbast_posting::clock::is_zone(ctx, &z).await? => z,
        _ => {
            return Err(invalid(
                "time_zone",
                "`time_zone` must be an IANA name such as Asia/Baghdad",
            ));
        }
    };

    if base_currency_locked(ctx).await? && currency != util::base_unit(ctx).await? {
        let why = "the base currency cannot change once something is in the books";
        let mut e = Code::Validation.with(why, &[]);
        e.errors = vec![sotun_types::FieldError::new(
            "currency",
            "profile.currency_locked",
            why,
        )];
        return Err(e);
    }
    let unit = ensure_currency(ctx, &currency).await?;
    if !second.is_empty() && second != currency {
        ensure_currency(ctx, &second).await?;
    }
    let data = json!({
        "preset": preset,
        "currency": currency,
        "second_currency": second,
        "calendar": calendar,
        "weight_unit": weight_unit,
        "mithqal_grams": mithqal.normalize().to_string(),
        "rounding_minor": rounding.to_string(),
        "tax_rate_pct": tax.normalize().to_string(),
        "time_zone": zone,
    });
    let name = match preset.as_str() {
        "krg" => "Kurdistan Region",
        "iran" => "Iran",
        _ => "Custom",
    };
    upsert(
        ctx,
        "setup",
        "country_profile",
        json!({ "code": preset }),
        json!({ "name": name, "data": data }),
    )
    .await?;
    Ok(st::rec(json!({
        "base_unit": unit.to_string(),
        "country_profile": preset,
        "cash_rounding_step_minor": st::minor_json(rounding),
    })))
}

/// `sb_setup.setup.complete`.
pub async fn complete(ctx: &Ctx, input: &Value) -> Result<Value> {
    let mut fields = company_fields(util::object(input, "company")?)?;
    let profile = util::object(input, "profile")?;
    let edition = match input.get("edition_profile").and_then(Value::as_str) {
        Some(p) => valid_edition(p)?,
        None if input.get("gold").and_then(Value::as_bool).unwrap_or(false) => "gold",
        None => "general",
    };
    fields.extend(apply_profile(ctx, profile).await?);
    if let Some(names) = valid_system_names(input)? {
        fields.insert("system_names".into(), names);
    }
    fields.insert("setup_done".into(), Value::Bool(true));
    fields.insert("edition_profile".into(), json!(edition));
    if edition == "inventory" {
        // a shop starts with a copy of its books every day, thirty of them kept
        fields.insert("backup_auto".into(), json!(true));
        fields.insert("backup_keep_count".into(), json!(30));
    }
    // what was filled in when the company was made is kept where the wizard leaves it empty
    fields.retain(|_, v| v.as_str() != Some(""));
    let known = util::company(ctx).await?;
    let own_year = known
        .as_ref()
        .and_then(|c| st::str_of(c, "fiscal_year_start"))
        .is_some_and(|d| !d.is_empty() && d != "01-01");
    // a Solar Hijri shop's books run from Nowruz unless it says otherwise
    if edition == "inventory" && !own_year && text(profile, "calendar") == "jalali" {
        fields
            .entry("fiscal_year_start")
            .or_insert_with(|| json!("03-21"));
    }
    upsert_company(ctx, fields).await?;
    sync_gold_flag(ctx, edition).await?;
    seed_cash_box(ctx, input).await?;
    seed_chart(ctx, input).await?;
    let existing = series_by_key(ctx).await?;
    for (key, prefix) in DOC_TYPES {
        if !existing.contains_key(key) {
            st::create(
                ctx,
                "setup",
                "number_series",
                &st::rec(json!({
                    "key": key, "prefix": prefix, "next": 1, "padding": DEFAULT_PADDING
                })),
                &[],
            )
            .await?;
        }
    }
    Ok(json!({ "ok": true }))
}

/// System accounts made on first use whose names the client may send in the setup language.
const SYSTEM_NAME_KEYS: [&str; 44] = [
    // The core control accounts (`sarbast_posting::keys`), made on the first document that needs them.
    "cash",
    "bank",
    "ar",
    "ap",
    "sales",
    "sales_returns",
    "purchases",
    "cogs",
    "inventory",
    "tax_payable",
    "tax_receivable",
    "rounding",
    "retained_earnings",
    "opening_balance",
    "stock_adjustment",
    "cash_over_short",
    "fx_clearing",
    "cheques_on_hand",
    "cheques_payable",
    "general_expense",
    "other_income",
    "fx_gain_loss",
    // not an account: the party that stands for customers nobody names
    "walk_in_customer",
    // The gold app's accounts (`sarbast-gold` `ACCOUNTS`), made on the first gold document.
    "gold_profit",
    "gold_sales_discount",
    "gold_stock",
    "gold_party",
    "gold_cost_of_sales",
    "gold_opening",
    "gold_weight_diff",
    "gold_sales",
    "gold_wage",
    "gold_purchases",
    "gold_making_cost",
    "coin_stock",
    "coin_party",
    "stone_stock",
    "stone_cost",
    "plating_income",
    "plating_cost",
    "gold_workshop",
    "gold_workshop_loss",
    "gold_conversion",
    "coin_cost",
];

/// `system_names` from `setup.complete`: `{key: name}` for the keys above, each 1 to 60 characters.
fn valid_system_names(input: &Value) -> Result<Option<Value>> {
    let Some(names) = input.get("system_names") else {
        return Ok(None);
    };
    let names = names
        .as_object()
        .ok_or_else(|| invalid("system_names", "`system_names` must be an object"))?;
    let mut out = Map::new();
    for (key, v) in names {
        if !SYSTEM_NAME_KEYS.contains(&key.as_str()) {
            return Err(invalid(
                "system_names",
                format!("`{key}` is not a system account name"),
            ));
        }
        let name = v.as_str().map(str::trim).unwrap_or("");
        if name.is_empty() || name.chars().count() > 60 {
            return Err(invalid(
                "system_names",
                format!("the name for `{key}` must be 1 to 60 characters"),
            ));
        }
        out.insert(key.clone(), json!(name));
    }
    Ok(Some(Value::Object(out)))
}

/// Default cash name when the client sends none (the wizard sends one in the setup language).
const DEFAULT_CASH_BOX: &str = "Cash";

/// D8: one cash box in the base currency exists after setup, so the first opening balance and
/// voucher have a box to use. Idempotent: nothing is added when a cash box already exists.
async fn seed_cash_box(ctx: &Ctx, input: &Value) -> Result<()> {
    let boxes = st::list_all(ctx, "money", "cash_account", None, &["code"]).await?;
    if boxes.iter().any(|r| st::str_of(r, "kind") == Some("cash")) {
        return Ok(());
    }
    let name = input
        .get("cash_box_name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .unwrap_or(DEFAULT_CASH_BOX);
    sarbast_money::cash_accounts::save(ctx, &json!({ "name": name, "kind": "cash" })).await?;
    Ok(())
}

/// F4/6.3: the chart of accounts the chosen business template asks for. The client sends the
/// template already named in the setup language (`coa`: `{code, name, type, parent_code?,
/// is_group}` rows, parents first); the server only creates what is missing, so running setup
/// again, or a code the owner already uses, changes nothing.
async fn seed_chart(ctx: &Ctx, input: &Value) -> Result<()> {
    let Some(rows) = input.get("coa").and_then(Value::as_array) else {
        return Ok(());
    };
    let mut ids: HashMap<String, String> = sarbast_ledger::accounts::sums(ctx, None, None)
        .await?
        .into_iter()
        .map(|r| (r.code, r.id.to_string()))
        .collect();
    for row in rows {
        let code = row.get("code").and_then(Value::as_str).unwrap_or("").trim();
        if code.is_empty() || ids.contains_key(code) {
            continue;
        }
        let parent = row
            .get("parent_code")
            .and_then(Value::as_str)
            .and_then(|c| ids.get(c.trim()))
            .cloned();
        let saved = sarbast_ledger::chart::save_account(
            ctx,
            &json!({
                "code": code,
                "name": row.get("name").cloned().unwrap_or(Value::Null),
                "type": row.get("type").cloned().unwrap_or(Value::Null),
                "parent_id": parent,
                "is_group": row.get("is_group").and_then(Value::as_bool).unwrap_or(false),
                "active": true,
            }),
        )
        .await?;
        if let Some(id) = saved.get("id").and_then(Value::as_str) {
            ids.insert(code.to_string(), id.to_string());
        }
    }
    Ok(())
}

async fn series_by_key(ctx: &Ctx) -> Result<HashMap<String, Record>> {
    // every row: parties with their own document count add `party:<id>` series
    Ok(st::list_all(ctx, "setup", "number_series", None, &["key"])
        .await?
        .into_iter()
        .filter_map(|r| {
            st::str_of(&r, "key")
                .map(str::to_string)
                .map(|k| (k, r.clone()))
        })
        .collect())
}

/// UI permission keys implied by a role.
pub fn permissions(role: &str) -> Vec<&'static str> {
    match role {
        "owner" | "admin" => vec!["all"],
        "ledger.accountant" => vec!["journal", "reports", "close"],
        "ledger.clerk" => vec!["reports"],
        "trade.manager" => vec!["sell", "buy"],
        "money.manager" => vec!["money"],
        "stock.manager" | "shop.keeper" => vec!["stock"],
        "shop.seller" => vec!["sell", "money"],
        _ => vec![],
    }
}

/// Roles the settings page lists before any member-only roles.
const KNOWN_ROLES: [&str; 19] = [
    "gold.manager",
    "gold.viewer",
    "owner",
    "admin",
    "member",
    "ledger.accountant",
    "ledger.clerk",
    "setup.manager",
    "setup.viewer",
    "party.manager",
    "party.viewer",
    "stock.manager",
    "stock.viewer",
    "trade.manager",
    "trade.viewer",
    "money.manager",
    "money.viewer",
    "shop.seller",
    "shop.keeper",
];

/// The role shown for a member: owner, then admin, then the first app role, else member.
pub fn main_role(roles: &[String]) -> String {
    for r in ["owner", "admin"] {
        if roles.iter().any(|x| x == r) {
            return r.into();
        }
    }
    roles
        .iter()
        .find(|r| r.as_str() != "member")
        .cloned()
        .unwrap_or_else(|| "member".into())
}

/// The `platform` and display name of a signed-in device, read from its user agent.
fn device_kind(ua: &str) -> (&'static str, String) {
    let has = |k: &str| ua.contains(k);
    let platform = if has("Tauri") {
        "desktop"
    } else if has("; wv)") || ua.starts_with("okhttp") {
        "android"
    } else {
        "web"
    };
    let first = |list: &[(&'static str, &'static str)]| {
        list.iter().find(|(k, _)| has(k)).map(|(_, name)| *name)
    };
    // Order matters: Edge also says Chrome, Chrome also says Safari, Android also says Linux.
    let browser = first(&[
        ("Edg", "Edge"),
        ("Firefox", "Firefox"),
        ("Chrome", "Chrome"),
        ("Safari", "Safari"),
    ]);
    let os = first(&[
        ("Android", "Android"),
        ("iPhone", "iPhone"),
        ("iPad", "iPad"),
        ("Windows", "Windows"),
        ("Mac OS", "macOS"),
        ("Linux", "Linux"),
    ]);
    let name = [browser, os].into_iter().flatten().collect::<Vec<_>>();
    let name = if name.is_empty() {
        ua.chars().take(40).collect()
    } else {
        name.join(" · ")
    };
    (platform, name)
}

/// The caller's signed-in devices. An API token has no login session, so it gets none.
async fn devices(ctx: &Ctx) -> Vec<Value> {
    let Ok(out) = ctx
        .kernel()
        .execute(ctx.internal(), "sotun.device.list", json!({}))
        .await
    else {
        return vec![];
    };
    out["items"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|d| {
            let (platform, name) = device_kind(d["user_agent"].as_str().unwrap_or_default());
            json!({
                "id": d["id"],
                "name": name,
                "platform": platform,
                "last_seen": d["last_seen_at"],
                "current": d["current"],
            })
        })
        .collect()
}

/// The roles that can be given out here: a shop is never offered a role of the gold trade, and
/// the shop roles exist in Sales & Inventory only.
async fn offered_roles(ctx: &Ctx) -> Result<Vec<&'static str>> {
    let shop = sarbast_posting::shop_roles::shop_edition(ctx).await?;
    Ok(KNOWN_ROLES
        .into_iter()
        .filter(|r| !r.starts_with(if shop { "gold." } else { "shop." }))
        .collect())
}

/// Replaces a member's roles. Sotun allows it to owners and admins only; the owner role is
/// never given or taken away here.
async fn set_roles(ctx: &Ctx, id: &str, held: &[String], wanted: &[Value]) -> Result<()> {
    let offered = offered_roles(ctx).await?;
    let mut roles: Vec<&str> = Vec::new();
    for v in wanted {
        let Some(role) = v.as_str() else {
            return Err(invalid("roles", "`roles` must be a list of role names"));
        };
        if !offered.contains(&role) && !held.iter().any(|h| h == role) {
            return Err(invalid("roles", "unknown role"));
        }
        if !roles.contains(&role) {
            roles.push(role);
        }
    }
    if roles.is_empty() {
        roles.push("member");
    }
    if roles.contains(&"owner") != held.iter().any(|h| h == "owner") {
        return Err(invalid("roles", "the owner role cannot be changed here"));
    }
    if roles.len() == held.len() && roles.iter().all(|r| held.iter().any(|h| h == r)) {
        return Ok(());
    }
    ctx.kernel()
        .execute(
            ctx.internal(),
            "sotun.member.set_roles",
            json!({ "user_id": id, "roles": roles }),
        )
        .await?;
    Ok(())
}

async fn save_user(ctx: &Ctx, u: &Map<String, Value>) -> Result<()> {
    let id = u.get("id").and_then(Value::as_str).unwrap_or("");
    let Some(active) = u.get("active").and_then(Value::as_bool) else {
        return Err(invalid("active", "`active` must be true or false"));
    };
    let members = util::members(ctx).await;
    let current = members.iter().find(|m| m.user_id.to_string() == id);
    if let Some(list) = u.get("roles").and_then(Value::as_array) {
        let current = current.ok_or_else(|| invalid("id", "no such user"))?;
        set_roles(ctx, id, &current.roles, list).await?;
    } else if let Some(role) = u.get("role_id").and_then(Value::as_str)
        && current.is_some_and(|m| main_role(&m.roles) != role)
    {
        return Err(Code::NotImplemented.with(
            "send the full `roles` list to change a user's access",
            &[("section", "user".into())],
        ));
    }
    if let Some(l) = u.get("limits") {
        save_limits(ctx, id, l).await?;
    }
    ctx.kernel()
        .execute(
            ctx.internal(),
            "sotun.member.set_active",
            json!({ "user_id": id, "active": active }),
        )
        .await?;
    Ok(())
}

/// Store one user's limits (TP-259) in the company record; an empty limit set removes the entry.
async fn save_limits(ctx: &Ctx, id: &str, l: &Value) -> Result<()> {
    let o = l
        .as_object()
        .ok_or_else(|| invalid("limits", "`limits` must be an object"))?;
    let cap = match o.get("max_invoice_minor") {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.trim().to_string(),
        Some(_) => {
            return Err(invalid(
                "max_invoice_minor",
                "the amount limit must be text",
            ));
        }
    };
    if !cap.is_empty() && (cap.len() > 18 || !cap.bytes().all(|b| b.is_ascii_digit())) {
        return Err(invalid(
            "max_invoice_minor",
            "the amount limit must be whole minor units",
        ));
    }
    let pct = match o.get("max_discount_pct") {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.trim().to_string(),
        Some(_) => {
            return Err(invalid(
                "max_discount_pct",
                "the discount limit must be text",
            ));
        }
    };
    if !pct.is_empty()
        && (pct.len() > 3
            || !pct.bytes().all(|b| b.is_ascii_digit())
            || pct.parse::<u32>().unwrap_or(101) > 100)
    {
        return Err(invalid(
            "max_discount_pct",
            "the discount limit must be a whole percent from 0 to 100",
        ));
    }
    let max_lines = match o.get("max_lines") {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.trim().to_string(),
        Some(_) => return Err(invalid("max_lines", "the line count limit must be text")),
    };
    if !max_lines.is_empty()
        && (max_lines.len() > 4 || !max_lines.bytes().all(|b| b.is_ascii_digit()))
    {
        return Err(invalid(
            "max_lines",
            "the line count limit must be a whole number",
        ));
    }
    let line_pct = match o.get("max_line_discount_pct") {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.trim().to_string(),
        Some(_) => {
            return Err(invalid(
                "max_line_discount_pct",
                "the line discount limit must be text",
            ));
        }
    };
    if !line_pct.is_empty()
        && (line_pct.len() > 3
            || !line_pct.bytes().all(|b| b.is_ascii_digit())
            || line_pct.parse::<u32>().unwrap_or(101) > 100)
    {
        return Err(invalid(
            "max_line_discount_pct",
            "the line discount limit must be a whole percent from 0 to 100",
        ));
    }
    let no_void = o.get("no_void").and_then(Value::as_bool).unwrap_or(false);
    let scale_only = o
        .get("scale_only")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let enter_doc_number = o
        .get("enter_doc_number")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let mut all = util::company(ctx)
        .await?
        .and_then(|c| c.get("user_limits").and_then(Value::as_object).cloned())
        .unwrap_or_default();
    if cap.is_empty()
        && pct.is_empty()
        && line_pct.is_empty()
        && max_lines.is_empty()
        && !no_void
        && !scale_only
        && !enter_doc_number
    {
        all.remove(id);
    } else {
        all.insert(
            id.to_string(),
            json!({ "max_invoice_minor": cap, "max_discount_pct": pct, "max_line_discount_pct": line_pct, "max_lines": max_lines, "no_void": no_void, "scale_only": scale_only, "enter_doc_number": enter_doc_number }),
        );
    }
    upsert_company(ctx, st::rec(json!({ "user_limits": all }))).await
}
/// `sb_setup.settings.get`.
pub async fn get(ctx: &Ctx) -> Result<Value> {
    let company = util::company(ctx).await?;
    let field = |k: &str| {
        company
            .as_ref()
            .and_then(|c| st::str_of(c, k))
            .unwrap_or("")
            .to_string()
    };
    let mut company_json: Map<String, Value> = COMPANY_FIELDS
        .iter()
        .map(|(k, _)| ((*k).to_string(), Value::String(field(k))))
        .collect();
    let seller_required = company
        .as_ref()
        .is_some_and(|c| st::bool_of(c, "seller_required"));
    company_json.insert("seller_required".into(), Value::Bool(seller_required));
    let allow_negative = company
        .as_ref()
        .is_some_and(|c| st::bool_of(c, "allow_negative_stock"));
    company_json.insert("allow_negative_stock".into(), Value::Bool(allow_negative));
    company_json.insert(
        "approval_required".into(),
        Value::Bool(
            company
                .as_ref()
                .is_some_and(|c| st::bool_of(c, "approval_required")),
        ),
    );
    let backdate = company
        .as_ref()
        .and_then(|c| match c.get("backdate_days")? {
            Value::String(s) => s.trim().parse::<u32>().ok(),
            v => v.as_u64().and_then(|n| u32::try_from(n).ok()),
        });
    company_json.insert("backdate_days".into(), json!(backdate));
    company_json.insert(
        "archived".into(),
        Value::Bool(company.as_ref().is_some_and(|c| st::bool_of(c, "archived"))),
    );
    for key in [
        "default_cash_box",
        "default_doc_currency",
        "live_rates",
        "registration_number",
        "email",
        "website",
        "brand_color",
    ] {
        company_json.insert(key.into(), Value::String(field(key)));
    }
    let fiscal = field("fiscal_year_start");
    company_json.insert(
        "fiscal_year_start".into(),
        Value::String(if fiscal.is_empty() {
            "01-01".into()
        } else {
            fiscal
        }),
    );

    let preset_code = field("country_profile");
    let stored = if preset_code.is_empty() {
        None
    } else {
        st::find_one(
            ctx,
            "setup",
            "country_profile",
            json!({ "code": preset_code }),
        )
        .await?
    };
    let mut profile = json!({
        "preset": "custom",
        "currency": "",
        "second_currency": "",
        "calendar": "gregorian",
        "weight_unit": "gram",
        "mithqal_grams": "4.608",
        "rounding_minor": "0",
        "tax_rate_pct": "0",
        "time_zone": sarbast_posting::clock::preset_zone(&preset_code),
    });
    if let (Some(p), Some(Value::Object(data))) = (
        profile.as_object_mut(),
        stored.as_ref().and_then(|r| r.get("data")),
    ) {
        for (k, v) in data {
            if p.contains_key(k) && !v.is_null() {
                p.insert(k.clone(), v.clone());
            }
        }
    }
    if PRESETS.contains(&preset_code.as_str()) {
        profile["preset"] = json!(preset_code);
    }
    profile["currency"] = json!(util::base_unit(ctx).await?);
    profile["currency_locked"] = json!(base_currency_locked(ctx).await?);
    let rounding = company
        .as_ref()
        .map(|c| st::minor_of(c, "cash_rounding_step_minor"))
        .unwrap_or(0);
    profile["rounding_minor"] = json!(rounding.to_string());

    let series = series_by_key(ctx).await?;
    let numbering: Vec<Value> = DOC_TYPES
        .iter()
        .map(|(key, prefix)| {
            let r = series.get(*key);
            json!({
                "doc_type": key,
                "prefix": r.and_then(|r| st::str_of(r, "prefix")).unwrap_or(prefix),
                "next": r.and_then(|r| st::int_of(r, "next")).unwrap_or(1).to_string(),
                "padding": r.and_then(|r| st::int_of(r, "padding")).unwrap_or(DEFAULT_PADDING),
            })
        })
        .collect();

    let members = util::members(ctx).await;
    let limits = company
        .as_ref()
        .and_then(|c| c.get("user_limits").and_then(Value::as_object).cloned())
        .unwrap_or_default();
    let users: Vec<Value> = members
        .iter()
        .map(|m| {
            json!({
                "id": m.user_id.to_string(),
                "name": m.name(),
                "username": if m.email.is_empty() { sarbast_ledger::documents::short_user(Some(m.user_id)) } else { m.email.clone() },
                "role_id": main_role(&m.roles),
                "roles": m.roles,
                "active": m.active,
                "last_login": "",
                "limits": limits.get(&m.user_id.to_string()).cloned().unwrap_or_else(|| json!({ "max_invoice_minor": "", "max_discount_pct": "", "no_void": false, "scale_only": false, "enter_doc_number": false })),
            })
        })
        .collect();
    let mut role_ids: Vec<String> = offered_roles(ctx)
        .await?
        .into_iter()
        .map(String::from)
        .collect();
    for m in &members {
        for r in &m.roles {
            if !role_ids.contains(r) {
                role_ids.push(r.clone());
            }
        }
    }
    let roles: Vec<Value> = role_ids
        .iter()
        .map(|r| json!({ "id": r, "name": r, "permissions": permissions(r) }))
        .collect();

    let kept: Vec<Value> = sotun_backup::keep::list(&backup_dir(ctx)?)
        .map_err(failed)?
        .into_iter()
        .map(|k| {
            let at = time::OffsetDateTime::from(k.modified)
                .format(&time::format_description::well_known::Rfc3339)
                .unwrap_or_default();
            json!({ "name": k.name, "bytes": k.bytes, "at": at })
        })
        .collect();

    let backup = json!({
        "files": kept,
        "last_backup": field("last_backup"),
        "auto": company.as_ref().map(|c| st::bool_of(c, "backup_auto")).unwrap_or(false),
        "keep_days": company
            .as_ref()
            .and_then(|c| st::int_of(c, "backup_keep_days"))
            .unwrap_or(DEFAULT_KEEP_DAYS),
        "keep_count": company
            .as_ref()
            .and_then(|c| st::int_of(c, "backup_keep_count"))
            .unwrap_or(DEFAULT_KEEP_COUNT),
        "interval_hours": company
            .as_ref()
            .and_then(|c| st::int_of(c, "backup_interval_hours"))
            .unwrap_or(DEFAULT_INTERVAL_HOURS),
        "last_auto": field("last_auto_backup"),
        "last_error": field("last_auto_error"),
        "folder": backup_dir(ctx).map(|d| d.display().to_string()).unwrap_or_default(),
    });

    // a restricted shop role needs the company's settings, not its people, devices or backups
    let restricted = sarbast_posting::shop_roles::restricted(ctx);
    let (users, roles) = if restricted {
        (vec![], vec![])
    } else {
        (users, roles)
    };
    let devices = if restricted {
        vec![]
    } else {
        devices(ctx).await
    };
    let backup = if restricted {
        json!({ "files": [], "last_backup": null, "auto": false, "keep_days": DEFAULT_KEEP_DAYS,
                "keep_count": DEFAULT_KEEP_COUNT, "interval_hours": DEFAULT_INTERVAL_HOURS,
                "last_auto": null, "last_error": null, "folder": "" })
    } else {
        backup
    };

    Ok(json!({
        "company": company_json,
        "profile": profile,
        "print": print_settings(company.as_ref().and_then(|c| c.get("print_settings"))),
        "sales": {
            "tax_mode": company
                .as_ref()
                .and_then(|c| st::str_of(c, "tax_mode"))
                .unwrap_or("line"),
        },
        "columns": company
            .as_ref()
            .and_then(|c| c.get("column_sets"))
            .filter(|v| v.is_object())
            .cloned()
            .unwrap_or_else(|| json!({})),
        "rates": company
            .as_ref()
            .and_then(|c| c.get("currency_rates"))
            .filter(|v| v.is_array())
            .cloned()
            .unwrap_or_else(|| json!([])),
        "numbering": numbering,
        "users": users,
        "roles": roles,
        "devices": devices,
        "backup": backup,
        "attachments": {
            "max_mb": company
                .as_ref()
                .and_then(|c| st::int_of(c, "attachment_max_mb"))
                .unwrap_or(crate::attachment::MAX_MB),
            "max_files": company
                .as_ref()
                .and_then(|c| st::int_of(c, "attachment_max_files"))
                .unwrap_or(crate::attachment::MAX_PER_OWNER as i64),
        },
        "edition": { "profile": sarbast_posting::modules::edition_profile(ctx).await? },
    }))
}

/// A backup file opened (decrypted when sealed) and verified: checksum, layout version, row
/// counts; attachment files must hash to what the file states.
async fn open_backup(input: &Value) -> Result<(crate::backup::Facts, bool, String)> {
    let password = input["password"].as_str().unwrap_or_default().to_string();
    let content = input["content"].as_str().unwrap_or_default();
    let sealed = sotun_backup::crypt::is_sealed(content);
    let text = if sealed {
        open_text(content.to_string(), password.clone()).await?
    } else {
        content.to_string()
    };
    // a file without the company would leave an empty workspace behind
    if !text.contains(
        "
{\"table\":\"setup_company\",",
    ) {
        return Err(sotun_types::Error::bad_request("backup.invalid")
            .detail("the file holds no company".to_string()));
    }
    let facts = crate::backup::inspect(&text)?;
    crate::attachment::verify_packed(&facts.body)?;
    Ok((facts, sealed, password))
}

fn tenant_of(ctx: &Ctx) -> Result<Uuid> {
    ctx.principal.tenant_id.ok_or_else(|| {
        sotun_types::Error::bad_request("tenant.required")
            .detail("this call needs an active workspace")
    })
}

/// Ledger totals of this workspace now: a backup goes only into one with no journal entries.
async fn target_ledger(ctx: &Ctx, tenant: Uuid) -> Result<crate::backup::LedgerCheck> {
    let pool = ctx.resource::<sqlx::PgPool>()?;
    let mut tx = sotun_db::begin(&pool, &ctx.principal).await?;
    crate::backup::ledger_check(tx.conn(), &schema_name(tenant)).await
}

/// `sb_setup.backup.check`: the dry run. Opens and verifies a backup file and says what a restore
/// would do, without changing anything.
pub async fn check(ctx: &Ctx, input: &Value) -> Result<Value> {
    let tenant = tenant_of(ctx)?;
    let (f, sealed, _) = open_backup(input).await?;
    let target = target_ledger(ctx, tenant).await?;
    Ok(json!({
        "sealed": sealed,
        "checksum": if f.has_meta { "ok" } else { "none" },
        "restorable": f.has_meta,
        "app_version": f.app_version,
        "schema_version": f.schema_version,
        "created_at": f.created_at,
        "company": crate::backup::company_name(&f.body),
        "tables": f.tables,
        "rows": f.rows,
        "target_entries": target.entries,
        "target_empty": target.entries == 0,
        "confirm_word": RESTORE_WORD,
    }))
}

/// `sb_setup.backup.restore`: put the records of a backup file into this workspace. Only a
/// workspace with no journal entries accepts it, and the restore word must be typed. All or
/// nothing; the restored ledger is balance-checked inside the same transaction. The records from
/// before are returned as a backup of their own.
pub async fn restore(ctx: &Ctx, input: &Value) -> Result<Value> {
    let tenant = tenant_of(ctx)?;
    let refused = |why: String| sotun_types::Error::bad_request("backup.invalid").detail(why);
    if input["confirm"].as_str() != Some(RESTORE_WORD) {
        return Err(sotun_types::Error::bad_request("backup.confirm")
            .detail(format!("type {RESTORE_WORD} to confirm")));
    }
    let (facts, _, password) = open_backup(input).await?;
    // A file with no closing line may be a copy cut short at a line boundary: nothing proves it is
    // whole, and a restore replaces the workspace. Only an explicit opt-in loads such a file.
    if !facts.has_meta && input["accept_unverified"].as_bool() != Some(true) {
        return Err(sotun_types::Error::bad_request("backup.unverified").detail(
            "the file has no checksum, so it cannot be proven complete; restore a backup made by this version, or confirm it explicitly",
        ));
    }
    if target_ledger(ctx, tenant).await?.entries > 0 {
        return Err(sotun_types::Error::bad_request("backup.not_empty")
            .detail("this workspace already has journal entries; restore into a new, empty one"));
    }
    let pool = ctx.resource::<sqlx::PgPool>()?;
    let files = ctx.resource::<FileService>()?;
    let content = crate::attachment::strip_manifest(&facts.body);
    let (rows, stored) = files.unpack_backup(&pool, ctx, &content).await?;
    let schema = schema_name(tenant);
    let replaced = async {
        let mut tx = sotun_db::begin(&pool, &ctx.principal).await?;
        let previous = sotun_backup::export_schema(tx.conn(), &schema).await?;
        let done =
            sotun_backup::import_schema(tx.conn(), &schema, &rows, &json!({ "tenant_id": tenant }))
                .await
                .map_err(|e| refused(e.to_string()))?;
        let ledger = crate::backup::ledger_check(tx.conn(), &schema).await?;
        if !ledger.ok() {
            return Err(refused(
                "the restored ledger is not balanced; nothing was changed".into(),
            ));
        }
        tx.commit().await?;
        Result::Ok((previous, done, ledger))
    }
    .await;
    let (previous, done, ledger) = match replaced {
        Ok(v) => v,
        Err(e) => {
            for id in stored {
                let _ = files.delete(&pool, ctx, id).await;
            }
            return Err(e);
        }
    };
    let previous = files.pack_backup(&pool, ctx, &previous.ndjson).await?;
    let sealed = !password.is_empty();
    let previous = if sealed {
        seal_text(previous, password).await?
    } else {
        previous
    };
    crate::backup_log::record(ctx, "restored", "");
    Ok(json!({
        "previous_sealed": sealed,
        "tables": done.tables,
        "rows": done.rows,
        "ledger": ledger.json(),
        "previous_name": format!("sarbast-before-restore-{}.ndjson{}", time::OffsetDateTime::now_utc().date(), if sealed { ".sealed" } else { "" }),
        "previous": previous,
    }))
}

/// `sb_setup.backup.run`: every record of the workspace as one file, and the time it was taken.
pub async fn backup(ctx: &Ctx, input: &Value) -> Result<Value> {
    let out = build_backup(ctx, input).await?;
    crate::backup_log::record(
        ctx,
        "downloaded",
        out["file_name"].as_str().unwrap_or_default(),
    );
    Ok(out)
}

async fn build_backup(ctx: &Ctx, input: &Value) -> Result<Value> {
    let tenant = ctx.principal.tenant_id.ok_or_else(|| {
        sotun_types::Error::bad_request("tenant.required")
            .detail("this call needs an active workspace")
    })?;
    if util::company(ctx).await?.is_none() {
        return Err(Code::NotFound.with(
            "the company is not set up yet; finish setup first",
            &[("model", "setup.company".into())],
        ));
    }
    let password = input["password"].as_str().unwrap_or_default().to_string();
    if !password.is_empty() && password.chars().count() < sotun_backup::crypt::MIN_PASSWORD {
        return Err(sotun_types::Error::bad_request("backup.password")
            .detail(sotun_backup::crypt::CryptError::ShortPassword.to_string()));
    }
    let now = time::OffsetDateTime::now_utc();
    let last_backup = now
        .format(&time::format_description::well_known::Rfc3339)
        .map_err(|e| sotun_types::Error::internal().detail(e.to_string()))?;
    // recorded first, so the file itself carries it
    upsert_company(ctx, st::rec(json!({ "last_backup": last_backup }))).await?;

    let pool = ctx.resource::<sqlx::PgPool>()?;
    let mut tx = sotun_db::begin(&pool, &ctx.principal).await?;
    let backup = sotun_backup::export_schema(tx.conn(), &schema_name(tenant)).await?;
    tx.commit().await?;
    let mut content = ctx
        .resource::<FileService>()?
        .pack_backup(&pool, ctx, &backup.ndjson)
        .await?;
    if !content.ends_with('\n') {
        content.push('\n');
    }
    content.push_str(&crate::attachment::manifest_line(ctx).await?);
    // closing line: app + layout version, row counts and the checksum of everything above
    let content = crate::backup::close(content, &last_backup);
    let sealed = !password.is_empty();
    let content = if sealed {
        seal_text(content, password).await?
    } else {
        content
    };
    // a downloaded file says which business, which day and why (the optional label)
    let business = util::company(ctx)
        .await?
        .and_then(|c| st::str_of(&c, "name").map(str::to_string))
        .unwrap_or_default();
    let mut file_name =
        labelled_backup_name(now, &business, input["label"].as_str().unwrap_or_default());
    if sealed {
        file_name.push_str(".sealed");
    }
    Ok(json!({
        "file_name": file_name,
        "sealed": sealed,
        "content": content,
        "tables": backup.tables,
        "rows": backup.rows,
        "last_backup": last_backup,
    }))
}

/// Password-protect a backup file (argon2id key, ChaCha20-Poly1305); runs off the async threads.
async fn seal_text(text: String, password: String) -> Result<String> {
    tokio::task::spawn_blocking(move || sotun_backup::crypt::seal(&text, &password))
        .await
        .map_err(|e| sotun_types::Error::internal().detail(e.to_string()))?
        .map_err(|e| sotun_types::Error::bad_request("backup.password").detail(e.to_string()))
}

/// Read a protected backup file back into plain text.
async fn open_text(text: String, password: String) -> Result<String> {
    tokio::task::spawn_blocking(move || sotun_backup::crypt::open(&text, &password))
        .await
        .map_err(|e| sotun_types::Error::internal().detail(e.to_string()))?
        .map_err(|e| sotun_types::Error::bad_request("backup.password").detail(e.to_string()))
}

/// A file-name piece: ASCII letters and digits, other runs become one dash, at most 30 characters.
fn slug(text: &str) -> String {
    let mut out = String::new();
    for c in text.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    out.truncate(30);
    out.trim_matches('-').to_string()
}

/// `sarbast-backup-<business>-<date>-<label>.ndjson`; empty pieces are left out.
fn labelled_backup_name(now: time::OffsetDateTime, business: &str, label: &str) -> String {
    let mut name = String::from("sarbast-backup");
    for part in [slug(business), now.date().to_string(), slug(label)] {
        if !part.is_empty() {
            name.push('-');
            name.push_str(&part);
        }
    }
    name.push_str(".ndjson");
    name
}

/// `sarbast-backup-<date>-<HHMMSS>.ndjson`: more than one automatic backup a day.
fn stamped_backup_name(now: time::OffsetDateTime) -> String {
    format!(
        "sarbast-backup-{}-{:02}{:02}{:02}.ndjson",
        now.date(),
        now.hour(),
        now.minute(),
        now.second()
    )
}

fn backup_name(now: time::OffsetDateTime) -> String {
    format!("sarbast-backup-{}.ndjson", now.date())
}

/// Where the automatic backups of the workspace are kept on this server.
fn backup_dir(ctx: &Ctx) -> Result<PathBuf> {
    let tenant = ctx.principal.tenant_id.ok_or_else(|| {
        sotun_types::Error::bad_request("tenant.required")
            .detail("this call needs an active workspace")
    })?;
    Ok(ctx
        .resource::<sotun_core::Config>()?
        .data_dir
        .join("backups")
        .join(tenant.to_string()))
}

fn failed(e: std::io::Error) -> sotun_types::Error {
    sotun_types::Error::internal().detail(e.to_string())
}

/// `sb_setup.backup.auto`: the hourly job. When automatic backup is on and one is due (no file
/// yet today, or the newest is older than the chosen hours), writes one on this server and drops
/// the ones beyond the number to keep (only files this job wrote in the workspace's own folder).
/// `{"force": true}` writes one now (used when the app closes). The outcome is recorded.
pub async fn auto(ctx: &Ctx, input: &Value) -> Result<Value> {
    let skipped = json!({ "written": false });
    let Some(company) = util::company(ctx).await? else {
        return Ok(skipped);
    };
    let force = input["force"].as_bool().unwrap_or(false);
    if !force && !st::bool_of(&company, "backup_auto") {
        return Ok(skipped);
    }
    match auto_write(ctx, &company, force).await {
        Ok(out) => {
            if out["written"] == true {
                let at = time::OffsetDateTime::now_utc()
                    .format(&time::format_description::well_known::Rfc3339)
                    .unwrap_or_default();
                upsert_company(
                    ctx,
                    st::rec(json!({ "last_auto_backup": at, "last_auto_error": "" })),
                )
                .await?;
            }
            Ok(out)
        }
        Err(e) => {
            let why: String = e.to_string().chars().take(300).collect();
            let _ = upsert_company(ctx, st::rec(json!({ "last_auto_error": why }))).await;
            Err(e)
        }
    }
}

async fn auto_write(ctx: &Ctx, company: &Record, force: bool) -> Result<Value> {
    let dir = backup_dir(ctx)?;
    let now = time::OffsetDateTime::now_utc();
    let every = st::int_of(company, "backup_interval_hours")
        .unwrap_or(DEFAULT_INTERVAL_HOURS)
        .clamp(1, 168);
    let count = usize::try_from(
        st::int_of(company, "backup_keep_count")
            .unwrap_or(DEFAULT_KEEP_COUNT)
            .clamp(1, 100),
    )
    .unwrap_or(7);
    let kept = sotun_backup::keep::list(&dir).map_err(failed)?;
    let daily = every == DEFAULT_INTERVAL_HOURS && !force;
    let name = if daily {
        backup_name(now)
    } else {
        stamped_backup_name(now)
    };
    let due = if force {
        true
    } else if daily {
        !kept.iter().any(|k| k.name == name)
    } else {
        let newest = kept.iter().map(|k| k.modified).max();
        newest.is_none_or(|m| {
            std::time::SystemTime::from(now)
                .duration_since(m)
                .is_ok_and(|d| d >= std::time::Duration::from_secs(every.unsigned_abs() * 3600))
        })
    };
    if !due {
        return Ok(json!({ "written": false }));
    }
    let days = st::int_of(company, "backup_keep_days").unwrap_or(DEFAULT_KEEP_DAYS);
    let out = build_backup(ctx, &json!({})).await?;
    let content = out["content"].as_str().unwrap_or_default();
    sotun_backup::keep::write(&dir, &name, content).map_err(failed)?;
    crate::backup_log::record(ctx, if force { "made" } else { "automatic" }, &name);
    crate::backup_log::mirror(ctx, &name, content);
    sotun_backup::keep::prune(&dir, u32::try_from(days).unwrap_or(1), now.into())
        .map_err(failed)?;
    // keep the newest `count`; the list holds only backup files in this workspace's own folder
    let mut all = sotun_backup::keep::list(&dir).map_err(failed)?;
    all.sort_by_key(|k| std::cmp::Reverse(k.modified));
    for old in all.into_iter().skip(count) {
        std::fs::remove_file(dir.join(&old.name)).map_err(failed)?;
    }
    Ok(json!({ "written": true, "file_name": name }))
}

/// `sb_setup.backup.get`: one of the backups kept on this server.
pub async fn kept(ctx: &Ctx, input: &Value) -> Result<Value> {
    let name = input["name"].as_str().unwrap_or_default();
    let content = sotun_backup::keep::read(&backup_dir(ctx)?, name)
        .map_err(|_| sotun_types::Error::not_found("backup.not_found"))?;
    crate::backup_log::record(ctx, "downloaded", name);
    Ok(json!({ "file_name": name, "content": content }))
}

/// One of the edition profiles (`general`, `inventory`, `gold`).
fn valid_edition(p: &str) -> Result<&'static str> {
    sarbast_posting::modules::PROFILES
        .iter()
        .copied()
        .find(|k| *k == p)
        .ok_or_else(|| invalid("profile", "`profile` must be general, inventory or gold"))
}

/// The gold module flag follows the profile (gold on exactly when the profile is `gold`).
async fn sync_gold_flag(ctx: &Ctx, profile: &str) -> Result<()> {
    upsert(
        ctx,
        "setup",
        "module_flag",
        json!({ "key": "gold" }),
        json!({ "enabled": profile == "gold" }),
    )
    .await?;
    Ok(())
}

/// `sb_setup.settings.save`: one section per call.
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    let section = input.get("section").and_then(Value::as_str).unwrap_or("");
    let value = input.get("value").unwrap_or(&Value::Null);
    let wrap = json!({ "value": value });
    match section {
        "company" => {
            let fields = company_fields(util::object(&wrap, "value")?)?;
            upsert_company(ctx, fields).await?;
        }
        "profile" => {
            let p = util::object(&wrap, "value")?;
            let fields = apply_profile(ctx, p).await?;
            upsert_company(ctx, fields).await?;
        }
        "numbering" => save_numbering(ctx, value).await?,
        "sales" => {
            let v = util::object(&wrap, "value")?;
            let tax_mode = one_of(v, "tax_mode", &["line", "invoice"], "line")?;
            upsert_company(ctx, st::rec(json!({ "tax_mode": tax_mode }))).await?;
        }
        "print" => {
            let settings = valid_print_settings(util::object(&wrap, "value")?)?;
            upsert_company(ctx, st::rec(json!({ "print_settings": settings }))).await?;
        }
        "backup" => {
            let b = util::object(&wrap, "value")?;
            let keep = util::int(b, "keep_days").unwrap_or(DEFAULT_KEEP_DAYS);
            if !(1..=365).contains(&keep) {
                return Err(invalid(
                    "keep_days",
                    "`keep_days` must be between 1 and 365",
                ));
            }
            let count = util::int(b, "keep_count").unwrap_or(DEFAULT_KEEP_COUNT);
            if !(1..=100).contains(&count) {
                return Err(invalid(
                    "keep_count",
                    "`keep_count` must be between 1 and 100",
                ));
            }
            let every = util::int(b, "interval_hours").unwrap_or(DEFAULT_INTERVAL_HOURS);
            if !(1..=168).contains(&every) {
                return Err(invalid(
                    "interval_hours",
                    "`interval_hours` must be between 1 and 168",
                ));
            }
            let auto = b.get("auto").and_then(Value::as_bool).unwrap_or(false);
            upsert_company(
                ctx,
                st::rec(json!({
                    "backup_auto": auto, "backup_keep_days": keep,
                    "backup_keep_count": count, "backup_interval_hours": every,
                })),
            )
            .await?;
        }
        "attachments" => {
            let a = util::object(&wrap, "value")?;
            let mb = util::int(a, "max_mb").unwrap_or(crate::attachment::MAX_MB);
            if !(1..=25).contains(&mb) {
                return Err(invalid("max_mb", "`max_mb` must be between 1 and 25"));
            }
            let files =
                util::int(a, "max_files").unwrap_or(crate::attachment::MAX_PER_OWNER as i64);
            if !(1..=50).contains(&files) {
                return Err(invalid("max_files", "`max_files` must be between 1 and 50"));
            }
            upsert_company(
                ctx,
                st::rec(json!({ "attachment_max_mb": mb, "attachment_max_files": files })),
            )
            .await?;
        }
        "columns" => {
            let sets = valid_column_sets(&wrap)?;
            upsert_company(ctx, st::rec(json!({ "column_sets": sets }))).await?;
        }
        "rates" => save_rates(ctx, value).await?,
        "user" => save_user(ctx, util::object(&wrap, "value")?).await?,
        // The edition is chosen once in `setup.complete` and fixed after it, so records never mix.
        "edition" | "modules" => {
            return Err(invalid(
                "section",
                "the edition is chosen once at first setup and cannot be changed",
            ));
        }
        _ => {
            return Err(invalid(
                "section",
                "`section` must be company, profile, numbering, print, columns, rates, backup, attachments, user, edition or modules",
            ));
        }
    }
    Ok(json!({ "ok": true }))
}

/// Most currency rows kept.
const MAX_RATES: usize = 1000;

/// `rates` section: the list of exchange rates (one unit of `code` is worth `rate` units of the base
/// currency). A row with a `date` (`YYYY-MM-DD`) is in force from that day until the next dated row
/// of the same currency, so a currency can keep a rate history; an undated row applies to any day
/// no dated row covers. A row keeps its old `at` stamp when its rate did not change.
async fn save_rates(ctx: &Ctx, value: &Value) -> Result<()> {
    let rows = value
        .as_array()
        .ok_or_else(|| invalid("rates", "`value` must be a list of rates"))?;
    if rows.len() > MAX_RATES {
        return Err(invalid("rates", "at most 1000 rates can be kept"));
    }
    let old = util::company(ctx).await?;
    let old_rows: Vec<Value> = old
        .as_ref()
        .and_then(|c| c.get("currency_rates"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let now = time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_default();
    let mut seen: Vec<String> = Vec::new();
    let mut out: Vec<Value> = Vec::new();
    for r in rows {
        let code = r
            .get("code")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_uppercase();
        if code.is_empty() || code.len() > 20 || !code.chars().all(|c| c.is_ascii_alphanumeric()) {
            return Err(invalid("code", "`code` must be a unit code such as USD"));
        }
        let date = r
            .get("date")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        if !date.is_empty() && sarbast_posting::posting::check_date(&date).is_err() {
            return Err(invalid("date", "`date` must be YYYY-MM-DD"));
        }
        let key = format!("{code}@{date}");
        if seen.contains(&key) {
            return Err(invalid("code", "each currency can be listed once per date"));
        }
        let rate = r
            .get("rate")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        let ok = Decimal::from_str(&rate)
            .map(|d| d > Decimal::ZERO)
            .unwrap_or(false);
        if !ok {
            return Err(invalid("rate", "`rate` must be a number above zero"));
        }
        let same = old_rows.iter().find(|o| {
            o["code"].as_str() == Some(code.as_str())
                && o["rate"].as_str() == Some(rate.as_str())
                && o["buy_rate"].as_str()
                    == r.get("buy_rate")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                && o["sell_rate"].as_str()
                    == r.get("sell_rate")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                && o["date"].as_str().unwrap_or("") == date
        });
        let at = same
            .and_then(|o| o["at"].as_str())
            .map(str::to_string)
            .unwrap_or_else(|| now.clone());
        seen.push(key);
        let mut row = json!({ "code": code, "rate": rate, "at": at });
        // optional buy and sell rates of a money changer; the plain `rate` stays the default
        for k in ["buy_rate", "sell_rate"] {
            let v = r
                .get(k)
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            if v.is_empty() {
                continue;
            }
            if !Decimal::from_str(v)
                .map(|d| d > Decimal::ZERO)
                .unwrap_or(false)
            {
                return Err(invalid(
                    k,
                    "the buy and sell rates must be numbers above zero",
                ));
            }
            row[k] = json!(v);
        }
        if !date.is_empty() {
            row["date"] = json!(date);
        }
        out.push(row);
    }
    upsert_company(ctx, st::rec(json!({ "currency_rates": out }))).await
}

/// Free rate feed (no key): units of each currency per one unit of the base currency.
const RATE_FEED: &str = "https://open.er-api.com/v6/latest/";

/// Takes the listed rows and a feed (`rates`: units of X per one base unit) and returns the rows with
/// fresh rates (one unit of X in base units, 6 decimals) plus the codes the feed did not have.
fn merge_feed(rows: &[Value], feed: &Value, today: &str) -> (Vec<Value>, Vec<String>) {
    let feed_rates = feed.get("rates").and_then(Value::as_object);
    let mut codes: Vec<&str> = Vec::new();
    for r in rows {
        let c = r["code"].as_str().unwrap_or("");
        if !c.is_empty() && !codes.contains(&c) {
            codes.push(c);
        }
    }
    let mut missing = Vec::new();
    let mut fresh = Vec::new();
    for code in &codes {
        let per_base = feed_rates
            .and_then(|m| m.get(*code))
            .and_then(|v| Decimal::from_str(&v.to_string()).ok())
            .filter(|d| *d > Decimal::ZERO);
        match per_base {
            Some(d) => {
                let rate = (Decimal::ONE / d).round_dp(6).normalize();
                fresh.push(json!({ "code": code, "rate": rate.to_string(), "date": today }));
            }
            None => missing.push(code.to_string()),
        }
    }
    // keep the history; today's fetched rate replaces a row already dated today
    let mut out: Vec<Value> = rows
        .iter()
        .filter(|r| {
            !(r["date"].as_str() == Some(today) && fresh.iter().any(|f| f["code"] == r["code"]))
        })
        .cloned()
        .collect();
    out.extend(fresh);
    (out, missing)
}

/// `sb_setup.rates.fetch`: adds today's rate from the free online feed for every currency already
/// in the list (older rows stay as history); currencies the feed lacks are reported back.
pub async fn fetch_rates(ctx: &Ctx) -> Result<Value> {
    let settings = get(ctx).await?;
    let base = settings["profile"]["currency"]
        .as_str()
        .unwrap_or("")
        .to_uppercase();
    let rows: Vec<Value> = settings["rates"].as_array().cloned().unwrap_or_default();
    if base.is_empty() || rows.is_empty() {
        return Err(invalid("rates", "add the currencies to refresh first"));
    }
    let feed = sotun_notify::fetch::get_json(&format!("{RATE_FEED}{base}"), 200_000).await?;
    if feed["result"].as_str().is_some_and(|r| r != "success") {
        return Err(
            sotun_types::Error::bad_request("fetch.format").detail("the feed refused the request")
        );
    }
    let today = sarbast_posting::clock::today(ctx).await?;
    let (out, missing) = merge_feed(&rows, &feed, &today);
    save_rates(ctx, &Value::Array(out)).await?;
    Ok(json!({ "ok": true, "missing": missing, "source": "open.er-api.com" }))
}

async fn save_numbering(ctx: &Ctx, value: &Value) -> Result<()> {
    let rules = value
        .as_array()
        .ok_or_else(|| invalid("numbering", "`value` must be a list of numbering rules"))?;
    let existing = series_by_key(ctx).await?;
    let mut checked = Vec::new();
    for rule in rules {
        let r = rule
            .as_object()
            .ok_or_else(|| invalid("numbering", "every numbering rule must be an object"))?;
        let doc_type = text(r, "doc_type");
        if !DOC_TYPES.iter().any(|(k, _)| *k == doc_type) {
            return Err(invalid(
                "doc_type",
                format!("unknown document type `{doc_type}`"),
            ));
        }
        let prefix = text(r, "prefix");
        if prefix.chars().count() > 20 {
            return Err(invalid("prefix", "`prefix` is longer than 20 characters"));
        }
        let padding = util::int(r, "padding").unwrap_or(DEFAULT_PADDING);
        if !(0..=12).contains(&padding) {
            return Err(invalid("padding", "`padding` must be between 0 and 12"));
        }
        let next =
            util::int(r, "next").ok_or_else(|| invalid("next", "`next` must be a number"))?;
        if next < 1 {
            return Err(invalid("next", "`next` must be at least 1"));
        }
        let stored = existing
            .get(&doc_type)
            .and_then(|s| st::int_of(s, "next"))
            .unwrap_or(1);
        if next < stored {
            return Err(Code::Validation.with(
                format!("`next` cannot go below {stored}: those numbers may already be used"),
                &[("field", "next".into()), ("doc_type", doc_type.clone())],
            ));
        }
        checked.push((doc_type, prefix, next, padding));
    }
    for (doc_type, prefix, next, padding) in checked {
        upsert(
            ctx,
            "setup",
            "number_series",
            json!({ "key": doc_type }),
            json!({ "prefix": prefix, "next": next, "padding": padding }),
        )
        .await?;
    }
    Ok(())
}

#[cfg(test)]
mod feed_tests {
    use super::*;

    #[test]
    fn merge_inverts_and_keeps_unknown() {
        let rows = vec![
            json!({ "code": "USD", "rate": "1300" }),
            json!({ "code": "XXX", "rate": "5" }),
        ];
        let feed = json!({ "rates": { "USD": 0.00078125 } });
        let (out, missing) = merge_feed(&rows, &feed, "2026-12-14");
        assert_eq!(out.len(), 3, "history kept, today's row added");
        assert_eq!(out[0]["rate"], "1300");
        assert_eq!(out[1]["rate"], "5");
        assert_eq!(out[2]["rate"], "1280");
        assert_eq!(out[2]["date"], "2026-12-14");
        assert_eq!(missing, vec!["XXX".to_string()]);
        let (again, _) = merge_feed(&out, &feed, "2026-12-14");
        assert_eq!(
            again.len(),
            3,
            "a second fetch the same day replaces today's row"
        );
    }
}

#[cfg(test)]
mod company_default_tests {
    use super::*;

    #[test]
    fn fiscal_year_start_is_a_real_month_and_day() {
        for ok in ["01-01", "03-21", "02-29", "12-31"] {
            assert!(valid_month_day(ok), "{ok}");
        }
        for bad in [
            "13-01", "00-10", "02-30", "04-31", "1-5", "01-1", "ab-cd", "0101", "",
        ] {
            assert!(!valid_month_day(bad), "{bad}");
        }
    }

    #[test]
    fn optional_company_texts_only_count_when_sent() {
        let mut out = Map::new();
        optional_company_texts(&st::rec(json!({ "name": "x" })), &mut out).unwrap();
        assert!(out.is_empty());
        optional_company_texts(
            &st::rec(json!({ "default_cash_box": " Main ", "default_doc_currency": "USD" })),
            &mut out,
        )
        .unwrap();
        assert_eq!(out["default_cash_box"], "Main");
        assert!(
            optional_company_texts(&st::rec(json!({ "live_rates": "{}" })), &mut Map::new())
                .is_err()
        );
        assert!(
            optional_company_texts(
                &st::rec(json!({ "default_doc_currency": "U$D" })),
                &mut Map::new()
            )
            .is_err()
        );
    }
}
