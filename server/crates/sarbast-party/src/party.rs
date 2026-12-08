//! Parties (customers and suppliers) with balances from the books (SB-13), their statement, and
//! the create command.

use std::collections::HashMap;

use sarbast_posting::errors::map_store;
use sarbast_posting::{Code, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::util::{base_unit_code, date_part, field_err, int_str, money, obj, phone_ok, text};

/// Party kinds the UI works with. The anchor enum also has `employee` and `other`; those stay
/// out of the customer and supplier lists.
pub const UI_KINDS: [&str; 3] = ["customer", "supplier", "both"];

/// Receivable minus payable (base minor units) per party, over counted entries. Positive means
/// the party owes us.
pub async fn balances(ctx: &Ctx) -> Result<HashMap<Uuid, i128>> {
    let jl = sql::table(ctx, "ledger", "journal_line")?;
    let je = sql::table(ctx, "ledger", "journal_entry")?;
    let acc = sql::table(ctx, "ledger", "account")?;
    let q = format!(
        "select l.party, coalesce(sum(l.base_debit_minor - l.base_credit_minor), 0)::text \
         from {jl} l join {je} e on e.id = l.entry join {acc} a on a.id = l.account \
         where l.party is not null and l.archived_at is null and e.archived_at is null \
           and e.state in {states} and a.system_key in ('ar', 'ap') \
         group by l.party",
        states = sql::COUNTED_STATES
    );
    let mut tx = sql::read_tx(ctx).await?;
    let rows: Vec<(Uuid, String)> = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    Ok(rows
        .into_iter()
        .map(|(id, n)| (id, n.parse::<i128>().unwrap_or(0)))
        .collect())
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
        "city": s("city"),
        "balance": money(unit, balance),
        "credit_limit": credit_limit,
        "tax_id": s("tax_id"),
        "address": s("address"),
        "notes": s("notes"),
        "created_on": date_part(r, "created_at"),
    })
}

/// Filter of the party list for a UI kind (`all` or missing = every UI kind).
fn kind_filter(kind: Option<&str>) -> Result<Value> {
    let kinds: Vec<&str> = match kind.unwrap_or("all") {
        "all" | "" => UI_KINDS.to_vec(),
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
    Ok(json!({ "kind": { "in": kinds } }))
}

/// `sb_party.party.list` -> `Party[]`.
pub async fn list(ctx: &Ctx, input: Value) -> Result<Value> {
    let f = kind_filter(input.get("kind").and_then(Value::as_str))?;
    let rows = st::list_all(ctx, "party", "party", Some(f), &["code"]).await?;
    let unit = base_unit_code(ctx).await?;
    let bal = balances(ctx).await?;
    let out: Vec<Value> = rows
        .iter()
        .map(|r| {
            let b = st::id_of(r)
                .ok()
                .and_then(|id| bal.get(&id).copied())
                .unwrap_or(0);
            to_ui(r, &unit, b)
        })
        .collect();
    Ok(Value::Array(out))
}

/// Checked fields of a new party, ready to store.
pub struct NewParty {
    pub name: String,
    pub kind: String,
    pub phone: Option<String>,
    pub city: Option<String>,
    pub credit_limit_minor: Option<i128>,
    pub tax_id: Option<String>,
    pub address: Option<String>,
    pub notes: Option<String>,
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
        if !UI_KINDS.contains(&kind.as_str()) {
            return Err(field_err(
                "kind",
                "validation",
                &format!("unknown party kind `{kind}`"),
            ));
        }
        let phone = text(input, "phone");
        if let Some(p) = &phone
            && !phone_ok(p)
        {
            return Err(field_err(
                "phone",
                "validation",
                "the phone number is not valid",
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
            city: text(input, "city"),
            credit_limit_minor,
            tax_id: text(input, "tax_id"),
            address: text(input, "address"),
            notes: text(input, "notes"),
        })
    }

    fn record(&self, code: &str) -> Record {
        let mut r = Record::new();
        r.insert("code".into(), json!(code));
        r.insert("name".into(), json!(self.name));
        r.insert("kind".into(), json!(self.kind));
        let opt = |r: &mut Record, k: &str, v: &Option<String>| {
            if let Some(v) = v {
                r.insert(k.into(), json!(v));
            }
        };
        opt(&mut r, "phone", &self.phone);
        opt(&mut r, "city", &self.city);
        opt(&mut r, "tax_id", &self.tax_id);
        opt(&mut r, "address", &self.address);
        opt(&mut r, "notes", &self.notes);
        if let Some(c) = self.credit_limit_minor {
            r.insert("credit_limit_minor".into(), json!(c.to_string()));
        }
        r
    }
}

/// Store a checked party: refuse a name already in use (any case), give it the next code of its
/// kind (`C-0001` customers and both, `S-0001` suppliers) and retry when a parallel create took
/// the same code.
pub async fn insert(ctx: &Ctx, p: &NewParty) -> Result<Record> {
    let prefix = if p.kind == "supplier" { "S-" } else { "C-" };
    let mut last = None;
    for _ in 0..5 {
        let all = st::list_all(ctx, "party", "party", None, &["code"]).await?;
        let wanted = p.name.to_lowercase();
        if all
            .iter()
            .any(|r| st::str_of(r, "name").is_some_and(|n| n.to_lowercase() == wanted))
        {
            return Err(field_err(
                "name",
                "party.name_taken",
                "a party with this name already exists",
            ));
        }
        let code =
            crate::util::next_code(prefix, 4, all.iter().filter_map(|r| st::str_of(r, "code")));
        match st::create(ctx, "party", "party", &p.record(&code), &[]).await {
            Ok(r) => return Ok(r),
            Err(e) if st::is_duplicate(&e) => last = Some(e),
            Err(e) => return Err(map_store(e)),
        }
    }
    Err(last.map_or_else(|| Code::DuplicateNumber.error(), map_store))
}

/// `sb_party.party.create` -> `Party`.
pub async fn create(ctx: &Ctx, input: Value) -> Result<Value> {
    let p = NewParty::parse(&input)?;
    let r = insert(ctx, &p).await?;
    let unit = base_unit_code(ctx).await?;
    Ok(to_ui(&r, &unit, 0))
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

/// `sb_party.party.statement` `{id}` -> `PartyStatement`: every receivable or payable movement of
/// the party in date order, with a running balance.
pub async fn statement(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = input
        .get("id")
        .and_then(Value::as_str)
        .and_then(|s| Uuid::parse_str(s).ok())
        .ok_or_else(|| field_err("id", "validation", "`id` must be a party id"))?;
    let party = st::get(ctx, "party", "party", id).await?;
    let unit = base_unit_code(ctx).await?;

    let jl = sql::table(ctx, "ledger", "journal_line")?;
    let je = sql::table(ctx, "ledger", "journal_entry")?;
    let acc = sql::table(ctx, "ledger", "account")?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let pay = sql::table(ctx, "money", "payment")?;
    let q = format!(
        "select e.date::text, coalesce(i.number, p.number, e.number, ''), \
                coalesce(i.kind::text, ''), coalesce(p.kind::text, ''), coalesce(e.source_kind, ''), \
                coalesce(i.id::text, p.id::text, e.id::text), \
                sum(l.base_debit_minor)::text, sum(l.base_credit_minor)::text \
         from {jl} l join {je} e on e.id = l.entry join {acc} a on a.id = l.account \
         left join {inv} i on i.id::text = split_part(e.source_id, ':', 1) \
         left join {pay} p on p.id::text = split_part(e.source_id, ':', 1) \
         where l.party = $1 and l.archived_at is null and e.archived_at is null \
           and e.state in {states} and a.system_key in ('ar', 'ap') \
         group by e.id, e.date, e.number, e.source_kind, e.created_at, \
                  i.id, i.number, i.kind, p.id, p.number, p.kind \
         order by e.date, e.created_at, e.id",
        states = sql::COUNTED_STATES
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
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;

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
        assert!(NewParty::parse(&json!({"name": "A", "kind": "employee"})).is_err());
        assert!(NewParty::parse(&json!({"name": "A", "phone": "12"})).is_err());
        assert!(NewParty::parse(&json!({"name": "A", "credit_limit_minor": "-1"})).is_err());
        assert!(kind_filter(Some("nope")).is_err());
    }
}
