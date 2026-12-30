//! Parties (customers and suppliers) with balances from the books (SB-13), their statement, and
//! the create, update and delete commands.

use std::collections::HashMap;

use sarbast_posting::errors::map_store;
use sarbast_posting::{Code, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::{Error, Result};
use uuid::Uuid;

use crate::profile;
use crate::util::{base_unit_code, date_part, field_err, int_str, money, obj, phone_ok, text};

/// Party kinds the UI trades with. The anchor enum also has `employee` (the sellers, TP-093)
/// and `other`; those stay out of the customer and supplier lists.
pub const UI_KINDS: [&str; 3] = ["customer", "supplier", "both"];
/// Staff: sellers named on sale lines.
pub const STAFF_KIND: &str = "employee";
/// Phonebook contacts that are neither customers nor suppliers (TP-171).
pub const OTHER_KIND: &str = "other";

/// A restricted shop role sees what customers owe for sales, never the payable side: that is what
/// the shop bought, and so what goods cost.
pub(crate) fn shown_accounts(ctx: &Ctx) -> &'static str {
    if sarbast_posting::shop_roles::restricted(ctx) {
        "('ar')"
    } else {
        "('ar', 'ap')"
    }
}

/// A restricted shop role deals with customers: a supplier's card, papers and record are refused.
pub(crate) async fn customers_only(ctx: &Ctx, id: Uuid) -> Result<()> {
    if sarbast_posting::shop_roles::restricted(ctx) {
        let party = st::get(ctx, "party", "party", id).await?;
        if st::str_of(&party, "kind") == Some("supplier") {
            return Err(customers_refusal());
        }
    }
    Ok(())
}

pub(crate) fn customers_refusal() -> Error {
    Error::new(403, "forbidden").detail("your role works with customers only")
}

/// [`balances_by_unit`] as the caller may see it (see [`shown_accounts`]).
pub(crate) async fn shown_balances(
    ctx: &Ctx,
    ids: Option<&[Uuid]>,
    as_of: Option<&str>,
) -> Result<HashMap<Uuid, HashMap<String, i128>>> {
    cells_of(ctx, ids, as_of, shown_accounts(ctx)).await
}

/// Every party's receivable minus payable in each unit it holds (D6, D17): the one query behind
/// every balance screen and report. Cells are the unit's own minor amounts (positive = the party
/// owes us); a zero cell is left out. `ids` narrows to some parties, `as_of` (YYYY-MM-DD) counts
/// entries up to that date.
pub async fn balances_by_unit(
    ctx: &Ctx,
    ids: Option<&[Uuid]>,
    as_of: Option<&str>,
) -> Result<HashMap<Uuid, HashMap<String, i128>>> {
    cells_of(ctx, ids, as_of, "('ar', 'ap')").await
}

async fn cells_of(
    ctx: &Ctx,
    ids: Option<&[Uuid]>,
    as_of: Option<&str>,
    accounts: &str,
) -> Result<HashMap<Uuid, HashMap<String, i128>>> {
    let jl = sql::table(ctx, "ledger", "journal_line")?;
    let je = sql::table(ctx, "ledger", "journal_entry")?;
    let acc = sql::table(ctx, "ledger", "account")?;
    let un = sql::table(ctx, "ledger", "unit")?;
    let q = format!(
        "select l.party, u.code::text, coalesce(sum(l.debit_minor - l.credit_minor), 0)::text \
         from {jl} l join {je} e on e.id = l.entry join {acc} a on a.id = l.account \
         join {un} u on u.id = l.unit \
         where l.party is not null and l.archived_at is null and e.archived_at is null \
           and e.state in {states} and a.system_key in {accounts} \
           and ($1::uuid[] is null or l.party = any($1)) \
           and ($2::date is null or e.date <= $2::date) \
         group by l.party, u.code",
        states = sql::COUNTED_STATES
    );
    let only: Option<Vec<Uuid>> = ids.map(<[Uuid]>::to_vec);
    let mut tx = sql::read_tx(ctx).await?;
    let rows: Vec<(Uuid, String, String)> = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .bind(only)
        .bind(as_of)
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    let mut out: HashMap<Uuid, HashMap<String, i128>> = HashMap::new();
    for (p, u, n) in rows {
        let minor = n.parse::<i128>().unwrap_or(0);
        if minor != 0 {
            out.entry(p).or_default().insert(u, minor);
        }
    }
    Ok(out)
}

/// What one party owed in one unit just before `entry`, in the order a statement lists entries
/// (date, then time posted), or now without an entry. Only live entries count (a reversed one and
/// its reversal are left out together); `skip` names sources that do not count (the payments of the
/// document the entry belongs to).
pub async fn balance_before(
    ctx: &Ctx,
    party: Uuid,
    unit: &str,
    entry: Option<Uuid>,
    skip: &[String],
) -> Result<i128> {
    let jl = sql::table(ctx, "ledger", "journal_line")?;
    let je = sql::table(ctx, "ledger", "journal_entry")?;
    let acc = sql::table(ctx, "ledger", "account")?;
    let un = sql::table(ctx, "ledger", "unit")?;
    let q = format!(
        "select coalesce(sum(l.debit_minor - l.credit_minor), 0)::text \
         from {jl} l join {je} e on e.id = l.entry join {acc} a on a.id = l.account \
         join {un} u on u.id = l.unit \
         where l.party = $1 and u.code::text = $2 and l.archived_at is null \
           and e.archived_at is null and e.state = 'posted' and e.reverses is null \
           and a.system_key in {accounts} \
           and ($3::uuid is null or (e.date, e.created_at, e.id) < \
                (select x.date, x.created_at, x.id from {je} x where x.id = $3)) \
           and not (split_part(coalesce(e.source_id, ''), ':', 1) = any($4))",
        accounts = shown_accounts(ctx)
    );
    let mut tx = sql::read_tx(ctx).await?;
    let n: String = sqlx::query_scalar(sqlx::AssertSqlSafe(q))
        .bind(party)
        .bind(unit)
        .bind(entry)
        .bind(skip.to_vec())
        .fetch_one(tx.conn())
        .await?;
    tx.commit().await?;
    Ok(n.parse().unwrap_or(0))
}

/// The base-unit cell of each party (receivable minus payable, base minor units; positive means
/// the party owes us). Foreign units have their own cells in [`balances_by_unit`], so a USD debt
/// is never mixed into this number (D6).
pub async fn balances(ctx: &Ctx) -> Result<HashMap<Uuid, i128>> {
    base_cells(ctx, balances_by_unit(ctx, None, None).await?).await
}

/// The base cell of each party out of a [`balances_by_unit`] map.
pub async fn base_cells(
    ctx: &Ctx,
    by_unit: HashMap<Uuid, HashMap<String, i128>>,
) -> Result<HashMap<Uuid, i128>> {
    let base = base_unit_code(ctx).await?;
    Ok(by_unit
        .into_iter()
        .filter_map(|(p, m)| m.get(&base).map(|n| (p, *n)))
        .collect())
}

/// Money cells of one party's map, base unit first, then the rest by code.
pub fn cells_json(base: &str, m: &HashMap<String, i128>) -> Vec<Value> {
    let mut keys: Vec<&String> = m.keys().collect();
    keys.sort_by(|a, b| (a.as_str() != base, a.as_str()).cmp(&(b.as_str() != base, b.as_str())));
    keys.into_iter().map(|k| money(k, m[k])).collect()
}

/// `sb_party.party.balances_by_unit` `{party_ids?, as_of?}` -> `[{party_id, balances}]`: one money
/// cell per unit the party holds (base first). Parties with nothing open are left out.
pub async fn balances_by_unit_cmd(ctx: &Ctx, input: Value) -> Result<Value> {
    let ids: Option<Vec<Uuid>> = match input.get("party_ids") {
        Some(Value::Array(a)) => Some(
            a.iter()
                .map(|v| {
                    v.as_str()
                        .and_then(|s| Uuid::parse_str(s).ok())
                        .ok_or_else(|| field_err("party_ids", "validation", "a party id"))
                })
                .collect::<Result<_>>()?,
        ),
        _ => None,
    };
    let as_of = match text(&input, "as_of") {
        Some(d) => Some(
            sarbast_posting::posting::check_date(&d)
                .map_err(|_| field_err("as_of", "validation", "as_of must be YYYY-MM-DD"))?,
        ),
        None => None,
    };
    let base = base_unit_code(ctx).await?;
    let m = shown_balances(ctx, ids.as_deref(), as_of.as_deref()).await?;
    let mut rows: Vec<(Uuid, Vec<Value>)> =
        m.iter().map(|(p, c)| (*p, cells_json(&base, c))).collect();
    rows.sort_by_key(|(p, _)| *p);
    Ok(Value::Array(
        rows.into_iter()
            .map(|(p, v)| json!({ "party_id": p, "balances": v }))
            .collect(),
    ))
}

/// `sb_party.party.foreign_balances`: receivable minus payable per party in each non-base unit
/// (the unit's own minor amount; positive = the party owes us): `[{party_id, balance}]`. A view of
/// [`balances_by_unit`] without the base cell.
pub async fn foreign_balances(ctx: &Ctx) -> Result<Value> {
    let base = base_unit_code(ctx).await?;
    let m = shown_balances(ctx, None, None).await?;
    let mut rows: Vec<(Uuid, Vec<Value>)> = m
        .iter()
        .filter_map(|(p, c)| {
            let mut c = c.clone();
            c.remove(&base);
            (!c.is_empty()).then(|| (*p, cells_json(&base, &c)))
        })
        .collect();
    rows.sort_by_key(|(p, _)| *p);
    Ok(Value::Array(
        rows.into_iter()
            .map(|(p, v)| json!({ "party_id": p, "balance": v }))
            .collect(),
    ))
}

/// Role tags of a party record, in stored order.
pub fn roles_of(r: &Record) -> Vec<String> {
    st::str_of(r, "roles")
        .unwrap_or("")
        .split(',')
        .filter(|t| !t.is_empty())
        .map(str::to_string)
        .collect()
}

/// Checked role tags from the input array: lower case slugs, no repeats, at most 8.
fn parse_roles(input: &Value) -> Result<Option<String>> {
    let Some(arr) = input.get("roles") else {
        return Ok(None);
    };
    if arr.is_null() {
        return Ok(None);
    }
    let arr = arr
        .as_array()
        .ok_or_else(|| field_err("roles", "validation", "roles must be a list of tags"))?;
    let mut tags: Vec<String> = Vec::new();
    for v in arr {
        let t = v.as_str().unwrap_or("").trim().to_lowercase();
        let ok = !t.is_empty()
            && t.len() <= 24
            && t.starts_with(|c: char| c.is_ascii_lowercase())
            && t.chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_');
        if !ok {
            return Err(field_err(
                "roles",
                "validation",
                "a role tag is a short lower case word",
            ));
        }
        if !tags.contains(&t) {
            tags.push(t);
        }
    }
    if tags.len() > 8 {
        return Err(field_err("roles", "validation", "too many role tags"));
    }
    Ok(if tags.is_empty() {
        None
    } else {
        Some(tags.join(","))
    })
}

/// One party record as the UI `Party`.
pub fn to_ui(r: &Record, unit: &str, balance: i128) -> Value {
    let s = |k: &str| st::str_of(r, k).unwrap_or("").to_string();
    let credit_limit = match r.get("credit_limit_minor") {
        None | Some(Value::Null) => Value::Null,
        Some(_) => money(unit, st::minor_of(r, "credit_limit_minor")),
    };
    json!({
        "id": st::id_of(r).map(|u| u.to_string()).unwrap_or_default(),
        "code": s("code"),
        "name": s("name"),
        "kind": s("kind"),
        "phone": s("phone"),
        "phone2": s("phone2"),
        "phone3": s("phone3"),
        "phone4": s("phone4"),
        "group": s("group_name"),
        "roles": roles_of(r),
        "active": r.get("active").and_then(Value::as_bool).unwrap_or(true),
        "city": s("city"),
        "balance": money(unit, balance),
        "credit_limit": credit_limit,
        "tax_id": s("tax_id"),
        "address": s("address"),
        "notes": s("notes"),
        "card_id": s("card_id"),
        "has_photo": r.get("photo").is_some_and(|v| !v.is_null()),
        "created_on": date_part(r, "created_at"),
        "profile": profile::to_ui(r),
    })
}

/// The party kinds listed for a UI kind (`all` or missing = every trading kind; `staff`
/// adds the employees to it).
fn kinds_of(kind: Option<&str>, staff: bool) -> Result<Vec<&'static str>> {
    let kinds: Vec<&str> = match kind.unwrap_or("all") {
        "all" | "" if staff => UI_KINDS
            .iter()
            .copied()
            .chain([STAFF_KIND, OTHER_KIND])
            .collect(),
        "all" | "" => UI_KINDS.to_vec(),
        STAFF_KIND => vec![STAFF_KIND],
        OTHER_KIND => vec![OTHER_KIND],
        "customer" => vec!["customer", "both"],
        "supplier" => vec!["supplier", "both"],
        "both" => vec!["both"],
        other => {
            return Err(field_err(
                "kind",
                "validation",
                &format!("unknown party kind `{other}`"),
            ));
        }
    };
    Ok(kinds)
}

/// `sb_party.party.list` `{kind?, all?, staff?, sort?: "newest"}` -> `Party[]`. Hidden parties (TP-273) are left
/// out unless `all` is true; employees come with `kind: "employee"` or `staff: true`.
pub async fn list(ctx: &Ctx, input: Value) -> Result<Value> {
    let staff = input.get("staff").and_then(Value::as_bool).unwrap_or(false);
    let kinds = kinds_of(input.get("kind").and_then(Value::as_str), staff)?;
    // fixed words of `kinds_of`, so they may stand in the query as they are
    let mut only = format!("kind::text in ('{}')", kinds.join("', '"));
    // only the people with a birth date, for the birthday notice of the home screen
    let born = input.get("born").and_then(Value::as_bool).unwrap_or(false);
    if born {
        only.push_str(" and birth_date is not null");
    }
    let by = match input.get("sort").and_then(Value::as_str) {
        Some("newest") => "created_at desc",
        _ => "code",
    };
    let rows = sql::all_in_order(ctx, "party", "party", &only, by).await?;
    let role = input
        .get("role")
        .and_then(Value::as_str)
        .filter(|t| !t.is_empty());
    let all = input.get("all").and_then(Value::as_bool).unwrap_or(false);
    let unit = base_unit_code(ctx).await?;
    let few: Option<Vec<Uuid>> =
        born.then(|| rows.iter().filter_map(|r| st::id_of(r).ok()).collect());
    let cells = shown_balances(ctx, few.as_deref(), None).await?;
    let restricted = sarbast_posting::shop_roles::restricted(ctx);
    let out: Vec<Value> = rows
        .iter()
        .filter(|r| all || r.get("active").and_then(Value::as_bool) != Some(false))
        .filter(|r| !restricted || st::str_of(r, "kind") != Some("supplier"))
        .filter(|r| role.is_none_or(|t| roles_of(r).iter().any(|x| x == t)))
        .map(|r| {
            let mine = st::id_of(r).ok().and_then(|id| cells.get(&id));
            let b = mine.and_then(|m| m.get(&unit)).copied().unwrap_or(0);
            let mut v = to_ui(r, &unit, b);
            // every unit the party holds, base first (D6): the list shows one cell per unit
            if let (Some(m), Some(o)) = (mine, v.as_object_mut()) {
                o.insert("balances".into(), Value::Array(cells_json(&unit, m)));
            }
            v
        })
        .collect();
    Ok(Value::Array(out))
}

/// Checked fields of a new party, ready to store.
pub struct NewParty {
    pub name: String,
    pub kind: String,
    pub phone: Option<String>,
    /// `phone2`, `phone3`, `phone4`.
    pub more_phones: [Option<String>; 3],
    pub group: Option<String>,
    /// Comma separated role tags.
    pub roles: Option<String>,
    pub city: Option<String>,
    pub credit_limit_minor: Option<i128>,
    pub tax_id: Option<String>,
    pub address: Option<String>,
    pub notes: Option<String>,
    /// Profile and CRM values; empty when the input has no `profile`.
    pub profile: Vec<(&'static str, Value)>,
}

impl NewParty {
    /// Read and check a `PartyInput`.
    pub fn parse(input: &Value) -> Result<Self> {
        obj(input)?;
        let name = text(input, "name")
            .ok_or_else(|| field_err("name", "party.name_required", "the name is required"))?;
        if name.chars().count() > 200 {
            return Err(field_err("name", "validation", "the name is too long"));
        }
        let kind = text(input, "kind").unwrap_or_else(|| "customer".into());
        if !UI_KINDS.contains(&kind.as_str()) && kind != STAFF_KIND && kind != OTHER_KIND {
            return Err(field_err(
                "kind",
                "validation",
                &format!(
                    "unknown party kind `{kind}`; use one of {}, {STAFF_KIND}, {OTHER_KIND}",
                    UI_KINDS.join(", ")
                ),
            ));
        }
        let phone = phone_field(input, "phone")?;
        let more_phones = [
            phone_field(input, "phone2")?,
            phone_field(input, "phone3")?,
            phone_field(input, "phone4")?,
        ];
        let group = text(input, "group");
        if group.as_ref().is_some_and(|g| g.chars().count() > 100) {
            return Err(field_err(
                "group",
                "validation",
                "the group name is too long",
            ));
        }
        let credit_limit_minor = int_str(input, "credit_limit_minor", "credit_limit_minor")?;
        if credit_limit_minor.is_some_and(|v| v < 0) {
            return Err(field_err(
                "credit_limit_minor",
                "validation",
                "the credit limit cannot be negative",
            ));
        }
        Ok(Self {
            name,
            kind,
            phone,
            more_phones,
            group,
            roles: parse_roles(input)?,
            city: text(input, "city"),
            credit_limit_minor,
            tax_id: text(input, "tax_id"),
            address: text(input, "address"),
            notes: text(input, "notes"),
            profile: profile::parse(input)?,
        })
    }

    /// Every optional field with its stored name; `None` means empty.
    fn optional(&self) -> [(&'static str, Option<Value>); 11] {
        let t = |v: &Option<String>| v.as_ref().map(|v| json!(v));
        [
            ("phone", t(&self.phone)),
            ("phone2", t(&self.more_phones[0])),
            ("phone3", t(&self.more_phones[1])),
            ("phone4", t(&self.more_phones[2])),
            ("group_name", t(&self.group)),
            ("roles", t(&self.roles)),
            ("city", t(&self.city)),
            ("tax_id", t(&self.tax_id)),
            ("address", t(&self.address)),
            ("notes", t(&self.notes)),
            (
                "credit_limit_minor",
                self.credit_limit_minor.map(|c| json!(c.to_string())),
            ),
        ]
    }

    fn record(&self, code: &str) -> Record {
        let mut r = Record::new();
        r.insert("code".into(), json!(code));
        r.insert("name".into(), json!(self.name));
        r.insert("kind".into(), json!(self.kind));
        for (k, v) in self.optional() {
            if let Some(v) = v {
                r.insert(k.into(), v);
            }
        }
        for (k, v) in &self.profile {
            if !v.is_null() {
                r.insert((*k).into(), v.clone());
            }
        }
        self.add_norms(&mut r);
        r
    }

    /// The folded copies the person search runs on.
    fn add_norms(&self, r: &mut Record) {
        let phones: Vec<&str> = [self.phone.as_deref()]
            .into_iter()
            .chain(self.more_phones.iter().map(Option::as_deref))
            .flatten()
            .collect();
        for (k, v) in crate::search::norm_fields(&self.name, &phones) {
            r.insert(k.into(), v);
        }
    }

    /// A full replacement of the editable fields: an empty one is cleared.
    fn patch(&self) -> Record {
        let mut r = Record::new();
        r.insert("name".into(), json!(self.name));
        r.insert("kind".into(), json!(self.kind));
        for (k, v) in self.optional() {
            r.insert(k.into(), v.unwrap_or(Value::Null));
        }
        for (k, v) in &self.profile {
            r.insert((*k).into(), v.clone());
        }
        self.add_norms(&mut r);
        r
    }
}

fn phone_field(input: &Value, key: &str) -> Result<Option<String>> {
    let phone = text(input, key);
    if let Some(p) = &phone
        && !phone_ok(p)
    {
        return Err(field_err(
            key,
            "validation",
            "the phone number is not valid",
        ));
    }
    Ok(phone)
}

/// Whether another party already has this name (any case).
async fn name_used(ctx: &Ctx, name: &str, except: Option<Uuid>) -> Result<bool> {
    let t = sql::table(ctx, "party", "party")?;
    let mut tx = sql::read_tx(ctx).await?;
    let used: bool = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "select exists (select 1 from {t} where archived_at is null and lower(name) = lower($1) \
         and ($2::uuid is null or id <> $2))"
    )))
    .bind(name)
    .bind(except)
    .fetch_one(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(used)
}

fn name_taken() -> sotun_types::Error {
    field_err(
        "name",
        "party.name_taken",
        "a party with this name already exists",
    )
}

/// The code prefix of a party kind.
pub fn prefix_of(kind: &str) -> &'static str {
    match kind {
        "supplier" => "S-",
        STAFF_KIND => "E-",
        OTHER_KIND => "O-",
        _ => "C-",
    }
}

/// Store a checked party: refuse a name already in use (any case), give it the next code of its
/// kind (`C-0001` customers and both, `S-0001` suppliers, `E-0001` employees) and retry when a parallel create took
/// the same code.
pub async fn insert(ctx: &Ctx, p: &NewParty) -> Result<Record> {
    let prefix = prefix_of(&p.kind);
    let mut last = None;
    for _ in 0..5 {
        if name_used(ctx, &p.name, None).await? {
            return Err(name_taken());
        }
        let code = sql::next_code(ctx, "party", "party", prefix, 4).await?;
        match st::create(
            ctx,
            "party",
            "party",
            &p.record(&code),
            crate::search::NORM_ENGINE,
        )
        .await
        {
            Ok(r) => return Ok(r),
            Err(e) if st::is_duplicate(&e) => last = Some(e),
            Err(e) => return Err(map_store(e)),
        }
    }
    Err(last.map_or_else(|| Code::DuplicateNumber.error(), map_store))
}

/// `sb_party.party.create` -> `Party`.
pub async fn create(ctx: &Ctx, input: Value) -> Result<Value> {
    let mut p = NewParty::parse(&input)?;
    if sarbast_posting::shop_roles::restricted(ctx) {
        // a seller adds customers and phonebook contacts; suppliers and credit are the owner's
        if !matches!(p.kind.as_str(), "customer" | OTHER_KIND) {
            return Err(customers_refusal());
        }
        p.credit_limit_minor = None;
    }
    let r = insert(ctx, &p).await?;
    let unit = base_unit_code(ctx).await?;
    Ok(to_ui(&r, &unit, 0))
}

fn party_id(input: &Value) -> Result<Uuid> {
    input
        .get("id")
        .and_then(Value::as_str)
        .and_then(|s| Uuid::parse_str(s).ok())
        .ok_or_else(|| field_err("id", "validation", "`id` must be a party id"))
}

/// Whether anything is still open between us and the party: receivable and payable together, or the
/// metal account, in any unit.
async fn has_balance(ctx: &Ctx, party: Uuid) -> Result<bool> {
    let jl = sql::table(ctx, "ledger", "journal_line")?;
    let je = sql::table(ctx, "ledger", "journal_entry")?;
    let acc = sql::table(ctx, "ledger", "account")?;
    let q = format!(
        "select l.unit from {jl} l join {je} e on e.id = l.entry join {acc} a on a.id = l.account \
         where l.party = $1 and l.archived_at is null and e.archived_at is null \
           and e.state in {states} and a.system_key in ('ar', 'ap', 'gold_party') \
         group by l.unit having sum(l.debit_minor - l.credit_minor) <> 0",
        states = sql::COUNTED_STATES
    );
    let mut tx = sql::read_tx(ctx).await?;
    let open = sqlx::query(sqlx::AssertSqlSafe(q))
        .bind(party)
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    Ok(!open.is_empty())
}

/// Every model that points at a party.
const REFERENCES: [(&str, &str); 10] = [
    ("ledger", "journal_line"),
    ("trade", "invoice"),
    ("money", "payment"),
    ("money", "cheque"),
    ("gold", "voucher"),
    ("gold", "sale"),
    ("gold", "fixing"),
    ("gold", "intake"),
    ("gold", "consignment"),
    ("gold", "wholesale_tx"),
];

/// Whether any document or entry (drafts and archived ones too) names the party.
async fn in_use(ctx: &Ctx, party: Uuid) -> Result<bool> {
    let mut tx = sql::read_tx(ctx).await?;
    let mut found = false;
    let named = REFERENCES
        .iter()
        .map(|(app, model)| (*app, *model, "party"));
    // a seller is named on sale lines (TP-093)
    for (app, model, column) in named.chain([("trade", "invoice_line", "seller")]) {
        // an app that is not installed has no table and so no reference
        let Ok(table) = sql::table(ctx, app, model) else {
            continue;
        };
        let q = format!("select 1 from {table} where {column} = $1 limit 1");
        if sqlx::query(sqlx::AssertSqlSafe(q))
            .bind(party)
            .fetch_optional(tx.conn())
            .await?
            .is_some()
        {
            found = true;
            break;
        }
    }
    tx.commit().await?;
    Ok(found)
}

/// `sb_party.party.update` `{id, ..PartyInput, active?}` -> `Party`. Hiding a party that still has a
/// balance is refused, so no debt drops out of sight.
pub async fn update(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = party_id(&input)?;
    let p = NewParty::parse(&input)?;
    let current = st::get(ctx, "party", "party", id).await?;
    let restricted = sarbast_posting::shop_roles::restricted(ctx);
    if restricted {
        customers_only(ctx, id).await?;
        // what a contact is to the shop is the owner's to say
        if st::str_of(&current, "kind") != Some(p.kind.as_str()) {
            return Err(customers_refusal());
        }
    }
    if name_used(ctx, &p.name, Some(id)).await? {
        return Err(name_taken());
    }
    let mut patch = p.patch();
    if restricted {
        // the credit a customer gets stays as the owner set it
        patch.remove("credit_limit_minor");
        patch.remove("category");
    }
    if let Some(active) = input.get("active").and_then(Value::as_bool) {
        if !active && has_balance(ctx, id).await? {
            return Err(field_err(
                "active",
                "party.has_balance",
                "a party with an open balance cannot be hidden",
            ));
        }
        patch.insert("active".into(), json!(active));
    }
    let r = st::update(
        ctx,
        "party",
        "party",
        id,
        st::version_of(&current),
        &patch,
        crate::search::NORM_ENGINE,
    )
    .await?;
    let unit = base_unit_code(ctx).await?;
    let cells = shown_balances(ctx, Some(&[id]), None).await?;
    let balance = base_cells(ctx, cells).await?.get(&id).copied().unwrap_or(0);
    Ok(to_ui(&r, &unit, balance))
}

/// `sb_party.party.delete` `{id}`: only a party that no document has ever named.
pub async fn delete(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = party_id(&input)?;
    let current = st::get(ctx, "party", "party", id).await?;
    if in_use(ctx, id).await? {
        return Err(field_err(
            "id",
            "party.in_use",
            "this party has documents; hide it instead",
        ));
    }
    st::delete(ctx, "party", "party", id, st::version_of(&current)).await?;
    if let Some(old) = current.get("photo") {
        let files = ctx.resource::<sotun_files::FileService>()?;
        files
            .discard(&*ctx.resource::<sqlx::PgPool>()?, ctx, old)
            .await?;
    }
    Ok(json!({ "ok": true }))
}

/// Whether `added` more (base minor units, positive = they owe more) takes the party above its money
/// credit limit (TP-267). No limit never blocks; a limit of 0 means the party buys for cash only.
pub async fn over_credit_limit(ctx: &Ctx, party: Uuid, added: i128) -> Result<bool> {
    if added <= 0 {
        return Ok(false);
    }
    passes_limit(ctx, party, added).await
}

/// True when the balance the party carries now is above its credit limit.
pub async fn above_credit_limit(ctx: &Ctx, party: Uuid) -> Result<bool> {
    passes_limit(ctx, party, 0).await
}

async fn passes_limit(ctx: &Ctx, party: Uuid, added: i128) -> Result<bool> {
    let r = st::get(ctx, "party", "party", party).await?;
    // a cash buyer cannot carry a balance, whatever limit is typed (TP-266)
    let cash = st::str_of(&r, "category") == Some("cash_buyer");
    if !cash && matches!(r.get("credit_limit_minor"), None | Some(Value::Null)) {
        return Ok(false);
    }
    let limit = if cash {
        0
    } else {
        st::minor_of(&r, "credit_limit_minor")
    };
    // Sales & Inventory counts every currency at the rate frozen on its documents; gold keeps the
    // base-currency cell only.
    let balance = if sarbast_posting::modules::edition_profile(ctx).await? == "inventory" {
        book_value(ctx, party).await?
    } else {
        balances(ctx).await?.get(&party).copied().unwrap_or(0)
    };
    Ok(balance + added > limit)
}

/// Receivable minus payable of one party in every currency, in base minor units at the frozen rates.
async fn book_value(ctx: &Ctx, party: Uuid) -> Result<i128> {
    let jl = sql::table(ctx, "ledger", "journal_line")?;
    let je = sql::table(ctx, "ledger", "journal_entry")?;
    let acc = sql::table(ctx, "ledger", "account")?;
    let q = format!(
        "select coalesce(sum(l.base_debit_minor - l.base_credit_minor), 0)::text \
         from {jl} l join {je} e on e.id = l.entry join {acc} a on a.id = l.account \
         where l.party = $1 and l.archived_at is null and e.archived_at is null \
           and e.state in {states} and a.system_key in ('ar', 'ap')",
        states = sql::COUNTED_STATES
    );
    let mut tx = sql::read_tx(ctx).await?;
    let n: String = sqlx::query_scalar(sqlx::AssertSqlSafe(q))
        .bind(party)
        .fetch_one(tx.conn())
        .await?;
    tx.commit().await?;
    Ok(n.parse().unwrap_or(0))
}

fn doc_type(inv_kind: &str, pay_kind: &str, source_kind: &str) -> &'static str {
    match (inv_kind, pay_kind) {
        ("sale" | "sale_return", _) => "sale",
        ("purchase" | "purchase_return", _) => "purchase",
        (_, "receipt") => "receipt",
        (_, "payment") => "payment",
        _ if source_kind.contains("transfer") => "transfer",
        _ => "journal",
    }
}

/// `sb_party.party.rename_group` `{from, to}`: rename a group on every contact in it; an existing
/// `to` merges the two and an empty one dissolves the group (TP-080).
pub async fn rename_group(ctx: &Ctx, input: Value) -> Result<Value> {
    let from =
        text(&input, "from").ok_or_else(|| field_err("from", "validation", "name the group"))?;
    let to = text(&input, "to");
    if to.as_ref().is_some_and(|g| g.chars().count() > 100) {
        return Err(field_err("to", "validation", "the group name is too long"));
    }
    let filter = json!({ "group_name": { "eq": from } });
    let rows = st::list_all(ctx, "party", "party", Some(filter), &[]).await?;
    let patch = st::rec(json!({ "group_name": to }));
    for r in &rows {
        st::update(
            ctx,
            "party",
            "party",
            st::id_of(r)?,
            st::version_of(r),
            &patch,
            &[],
        )
        .await?;
    }
    Ok(json!({ "ok": true, "count": rows.len() }))
}

/// `sb_party.party.set_card` `{id, card_id}`: tie an RFID card to a party; empty removes it.
pub async fn set_card(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = party_id(&input)?;
    let card = text(&input, "card_id")
        .map(|c| c.trim().to_uppercase())
        .filter(|c| !c.is_empty());
    if card.as_ref().is_some_and(|c| c.chars().count() > 64) {
        return Err(field_err("card_id", "validation", "64 characters at most"));
    }
    let current = st::get(ctx, "party", "party", id).await?;
    if let Some(code) = &card {
        let filter = json!({ "card_id": { "eq": code } });
        for other in st::list_all(ctx, "party", "party", Some(filter), &[]).await? {
            if st::id_of(&other)? != id {
                return Err(field_err(
                    "card_id",
                    "party.card_used",
                    "this card is already on another contact",
                ));
            }
        }
    }
    st::update(
        ctx,
        "party",
        "party",
        id,
        st::version_of(&current),
        &st::rec(json!({ "card_id": card })),
        &[],
    )
    .await?;
    Ok(json!({ "ok": true, "card_id": card.unwrap_or_default() }))
}

/// `sb_party.party.set_photo` `{id, photo}`.
pub async fn set_photo(ctx: &Ctx, input: Value) -> Result<Value> {
    customers_only(ctx, party_id(&input)?).await?;
    crate::util::set_photo(ctx, "party", "party", party_id(&input)?, &input).await
}

/// `sb_party.party.photo` `{id}` -> `{data_url}`.
pub async fn photo(ctx: &Ctx, input: Value) -> Result<Value> {
    customers_only(ctx, party_id(&input)?).await?;
    crate::util::photo(ctx, "party", "party", party_id(&input)?).await
}

/// `sb_party.party.value_dates` `{as_of, id?}` -> every party with money to settle, split by
/// settlement date: due by `as_of`, due the next day, due later (TP-042). A line with no date of
/// its own counts on the invoice due date, else on the entry date. Positive: the party owes us.
pub async fn value_dates(ctx: &Ctx, input: Value) -> Result<Value> {
    let as_of = text(&input, "as_of")
        .and_then(|d| sarbast_posting::posting::check_date(&d).ok())
        .ok_or_else(|| field_err("as_of", "validation", "as_of must be YYYY-MM-DD"))?;
    let only = match text(&input, "id") {
        Some(_) => Some(party_id(&input)?),
        None => None,
    };
    let unit = base_unit_code(ctx).await?;
    let jl = sql::table(ctx, "ledger", "journal_line")?;
    let je = sql::table(ctx, "ledger", "journal_entry")?;
    let acc = sql::table(ctx, "ledger", "account")?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let pt = sql::table(ctx, "party", "party")?;
    let un = sql::table(ctx, "ledger", "unit")?;
    let day = "coalesce(l.value_date, i.due_date, e.date)";
    let net = "l.debit_minor - l.credit_minor";
    let q = format!(
        "select l.party, coalesce(max(p.name), ''), \
                coalesce(sum({net}) filter (where {day} <= $1::date), 0)::text, \
                coalesce(sum({net}) filter (where {day} = $1::date + 1), 0)::text, \
                coalesce(sum({net}) filter (where {day} > $1::date + 1), 0)::text \
         from {jl} l join {je} e on e.id = l.entry join {acc} a on a.id = l.account \
         left join {inv} i on i.id = {source} \
         join {un} u on u.id = l.unit \
         left join {pt} p on p.id = l.party \
         where l.party is not null and l.archived_at is null and e.archived_at is null \
           and e.state in {states} and a.system_key in {accounts} and u.code::text = $3 \
           and ($2::uuid is null or l.party = $2) \
         group by l.party \
         order by 2",
        source = SOURCE_UUID,
        states = sql::COUNTED_STATES,
        accounts = shown_accounts(ctx)
    );
    let mut tx = sql::read_tx(ctx).await?;
    let rows: Vec<(Uuid, String, String, String, String)> = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .bind(&as_of)
        .bind(only)
        .bind(&unit)
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;

    let mut total = (0i128, 0i128, 0i128);
    let mut out: Vec<Value> = Vec::new();
    for (id, name, due, tomorrow, later) in rows {
        let n = |s: &str| s.parse::<i128>().unwrap_or(0);
        let (due, tomorrow, later) = (n(&due), n(&tomorrow), n(&later));
        if due == 0 && tomorrow == 0 && later == 0 {
            continue;
        }
        total = (total.0 + due, total.1 + tomorrow, total.2 + later);
        out.push(json!({
            "party_id": id.to_string(),
            "name": name,
            "due": money(&unit, due),
            "tomorrow": money(&unit, tomorrow),
            "later": money(&unit, later),
            "total": money(&unit, due + tomorrow + later),
        }));
    }
    Ok(json!({
        "as_of": as_of,
        "rows": out,
        "due": money(&unit, total.0),
        "tomorrow": money(&unit, total.1),
        "later": money(&unit, total.2),
    }))
}

/// The document an entry `e` came from, as a uuid (null when the source is not one).
const SOURCE_UUID: &str = "case when split_part(e.source_id, ':', 1) ~ \
    '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' \
    then split_part(e.source_id, ':', 1)::uuid end";

/// `sb_party.party.statement` `{id, unit?}` -> `PartyStatement`: every receivable or payable
/// movement of the party in one unit (default: the base unit) in date order, with a running
/// balance in that unit, plus `balances`: the party's cell in every unit (D6, D17).
pub async fn statement(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = party_id(&input)?;
    let party = st::get(ctx, "party", "party", id).await?;
    customers_only(ctx, id).await?;
    let base = base_unit_code(ctx).await?;
    let unit = text(&input, "unit")
        .map(|u| u.trim().to_uppercase())
        .filter(|u| !u.is_empty())
        .unwrap_or_else(|| base.clone());

    let jl = sql::table(ctx, "ledger", "journal_line")?;
    let je = sql::table(ctx, "ledger", "journal_entry")?;
    let acc = sql::table(ctx, "ledger", "account")?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let pay = sql::table(ctx, "money", "payment")?;
    let un = sql::table(ctx, "ledger", "unit")?;
    let q = format!(
        "select e.date::text, coalesce(i.number, p.number, e.number, ''), \
                coalesce(i.kind::text, ''), coalesce(p.kind::text, ''), coalesce(e.source_kind, ''), \
                coalesce(i.id::text, p.id::text, e.id::text), \
                sum(l.debit_minor)::text, sum(l.credit_minor)::text \
         from {jl} l join {je} e on e.id = l.entry join {acc} a on a.id = l.account \
         join {un} u on u.id = l.unit \
         left join {inv} i on i.id = {source} \
         left join {pay} p on p.id = {source} \
         where l.party = $1 and l.archived_at is null and e.archived_at is null \
           and e.state in {states} and a.system_key in {accounts} and u.code::text = $2 \
         group by e.id, e.date, e.number, e.source_kind, e.created_at, \
                  i.id, i.number, i.kind, p.id, p.number, p.kind \
         order by e.date, e.created_at, e.id",
        source = SOURCE_UUID,
        states = sql::COUNTED_STATES,
        accounts = shown_accounts(ctx)
    );
    type Row = (
        String,
        String,
        String,
        String,
        String,
        String,
        String,
        String,
    );
    let mut tx = sql::read_tx(ctx).await?;
    let rows: Vec<Row> = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .bind(id)
        .bind(&unit)
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    let cells = shown_balances(ctx, Some(&[id]), None)
        .await?
        .remove(&id)
        .unwrap_or_default();
    // every currency that ever had a movement, also when it is zero now
    let mut tx = sql::read_tx(ctx).await?;
    let used: Vec<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "select distinct u.code::text from {jl} l join {je} e on e.id = l.entry \
         join {acc} a on a.id = l.account join {un} u on u.id = l.unit \
         where l.party = $1 and l.archived_at is null and e.archived_at is null \
           and e.state in {states} and a.system_key in ('ar', 'ap')",
        states = sql::COUNTED_STATES
    )))
    .bind(id)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    let mut units: Vec<&String> = used.iter().filter(|u| **u != base).collect();
    units.sort();
    units.insert(0, &base);

    let (mut run, mut td, mut tc) = (0i128, 0i128, 0i128);
    let lines: Vec<Value> = rows
        .into_iter()
        .map(|(date, no, ik, pk, sk, doc_id, d, c)| {
            let d = d.parse::<i128>().unwrap_or(0);
            let c = c.parse::<i128>().unwrap_or(0);
            run += d - c;
            td += d;
            tc += c;
            json!({
                "date": date,
                "doc_no": no,
                "doc_type": doc_type(&ik, &pk, &sk),
                "doc_id": doc_id,
                "debit": money(&unit, d),
                "credit": money(&unit, c),
                "balance": money(&unit, run),
            })
        })
        .collect();
    Ok(json!({
        "party": to_ui(&party, &unit, run),
        "unit": unit,
        "balances": cells_json(&base, &cells),
        "units": units,
        "opening": money(&unit, 0),
        "lines": lines,
        "total_debit": money(&unit, td),
        "total_credit": money(&unit, tc),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn doc_types() {
        assert_eq!(doc_type("sale_return", "", ""), "sale");
        assert_eq!(doc_type("purchase", "", ""), "purchase");
        assert_eq!(doc_type("", "receipt", ""), "receipt");
        assert_eq!(doc_type("", "payment", ""), "payment");
        assert_eq!(doc_type("", "", "money.transfer"), "transfer");
        assert_eq!(doc_type("", "", "ledger.manual"), "journal");
    }

    #[test]
    fn parse_checks() {
        let ok = NewParty::parse(&json!({"name": " Ali ", "kind": "both", "phone": "",
            "city": "Erbil", "credit_limit_minor": "5000", "tax_id": "", "address": "", "notes": ""}))
        .unwrap();
        assert_eq!(ok.name, "Ali");
        assert_eq!(ok.phone, None);
        assert_eq!(ok.credit_limit_minor, Some(5000));
        let e = NewParty::parse(&json!({"name": "  ", "kind": "customer"}))
            .err()
            .unwrap();
        assert_eq!(e.errors[0].code, "party.name_required");
        assert_eq!(e.errors[0].path, "name");
        assert!(NewParty::parse(&json!({"name": "A", "kind": "employee"})).is_ok());
        assert!(NewParty::parse(&json!({"name": "A", "kind": "nobody"})).is_err());
        assert!(NewParty::parse(&json!({"name": "A", "phone": "12"})).is_err());
        assert!(NewParty::parse(&json!({"name": "A", "credit_limit_minor": "-1"})).is_err());
        assert!(kinds_of(Some("nope"), false).is_err());
    }
}
