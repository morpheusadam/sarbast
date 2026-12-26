//! Shared helpers of the money area: input readers, lookups, balances and numbers.

use std::collections::HashMap;

use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use sarbast_posting::errors::params_of;
use sarbast_posting::{Code, numbering, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::{Error, FieldError, Result};
use uuid::Uuid;

/// The YAML app that holds the money models.
pub const APP: &str = "money";

/// An error with one field issue at `path` (the UI shows `core.error.<issue>` next to the field).
pub fn field_err(code: Code, path: &str, issue: &str, msg: &str) -> Error {
    code.error()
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

/// A minor-unit amount given as an integer string or number.
pub fn in_minor(v: &Value, k: &str) -> Option<i128> {
    match v.get(k)? {
        Value::String(s) => s.trim().parse::<i128>().ok(),
        Value::Number(n) => n.as_i64().map(i128::from),
        _ => None,
    }
}

/// A required date input, checked by the posting kernel (`YYYY-MM-DD`). Missing means today.
pub fn in_date(v: &Value, k: &str) -> Result<String> {
    match in_str(v, k) {
        Some(d) => sarbast_posting::posting::check_date(d)
            .map_err(|_| field_err(Code::Validation, k, "validation", "bad date")),
        None => Ok(today()),
    }
}

/// Today's date (UTC) as `YYYY-MM-DD`.
pub fn today() -> String {
    time::OffsetDateTime::now_utc().date().to_string()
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

/// Unit codes by id, read once per call.
#[derive(Default)]
pub struct Units(HashMap<Uuid, String>);

impl Units {
    pub async fn code(&mut self, ctx: &Ctx, id: Uuid) -> Result<String> {
        if let Some(c) = self.0.get(&id) {
            return Ok(c.clone());
        }
        let r = st::get(ctx, "ledger", "unit", id).await?;
        let c = st::str_of(&r, "code").unwrap_or("").to_string();
        self.0.insert(id, c.clone());
        Ok(c)
    }
}

/// The company record, if setup has created it.
pub async fn company(ctx: &Ctx) -> Result<Option<Record>> {
    Ok(st::list(ctx, "setup", "company", None, &[], 1)
        .await?
        .into_iter()
        .next())
}

/// The name for a system account made on first use. The client sends the names in the setup
/// language (`setup.complete {system_names}`); without one the English default stands.
pub async fn system_name(ctx: &Ctx, key: &str, default: &str) -> String {
    company(ctx)
        .await
        .ok()
        .flatten()
        .and_then(|c| {
            c.get("system_names")
                .and_then(|n| n.get(key))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|n| !n.is_empty())
                .map(str::to_string)
        })
        .unwrap_or_else(|| default.to_string())
}

/// The base unit of the books (`setup.company.base_unit`).
pub async fn base_unit(ctx: &Ctx) -> Result<Option<Uuid>> {
    Ok(company(ctx)
        .await?
        .and_then(|c| st::uuid_of(&c, "base_unit")))
}

/// A cash or bank account with its ledger account and unit resolved.
pub struct CashAcc {
    pub id: Uuid,
    pub name: String,
    pub kind: String,
    pub ledger: Option<Uuid>,
    pub unit_id: Option<Uuid>,
    pub unit: String,
}

impl CashAcc {
    /// The ledger account; an account without one cannot post.
    pub fn ledger_or(&self, path: &str) -> Result<Uuid> {
        self.ledger.ok_or_else(|| {
            field_err(
                Code::Validation,
                path,
                "money.account_required",
                "the cash account has no ledger account",
            )
        })
    }

    /// The unit id; an account without one and no company base unit cannot post.
    pub fn unit_or(&self) -> Result<Uuid> {
        self.unit_id.ok_or_else(|| {
            Code::Validation.with(
                "the cash account has no unit and the company has no base unit",
                &[("field", "unit".into())],
            )
        })
    }
}

/// Build a [`CashAcc`] from its record. `base` is the company base unit.
pub async fn cash_acc_of(
    ctx: &Ctx,
    r: &Record,
    base: Option<Uuid>,
    units: &mut Units,
) -> Result<CashAcc> {
    let unit_id = st::uuid_of(r, "unit").or(base);
    let unit = match unit_id {
        Some(u) => units.code(ctx, u).await?,
        None => String::new(),
    };
    Ok(CashAcc {
        id: st::id_of(r)?,
        name: st::str_of(r, "name").unwrap_or("").to_string(),
        kind: st::str_of(r, "kind").unwrap_or("cash").to_string(),
        ledger: st::uuid_of(r, "account"),
        unit_id,
        unit,
    })
}

/// Load a cash account named by an input field; missing or unknown is `money.account_required`
/// at `path`.
pub async fn cash_acc(ctx: &Ctx, id: Option<Uuid>, path: &str) -> Result<CashAcc> {
    let required = || {
        field_err(
            Code::Validation,
            path,
            "money.account_required",
            "choose a cash or bank account",
        )
    };
    let id = id.ok_or_else(required)?;
    let r = match st::get(ctx, APP, "cash_account", id).await {
        Ok(r) => r,
        Err(e) if is_code(&e, Code::NotFound) => return Err(required()),
        Err(e) => return Err(e),
    };
    let base = base_unit(ctx).await?;
    cash_acc_of(ctx, &r, base, &mut Units::default()).await
}

/// G-A25: an optional `unit` code on a payment request. Absent or empty means the account's own
/// currency; a different code is `money.unit_mismatch` (the amount would post in the wrong currency).
pub fn check_unit(input: &Value, acc: &CashAcc, path: &str) -> Result<()> {
    match in_str(input, "unit")
        .map(str::trim)
        .filter(|u| !u.is_empty())
    {
        Some(u) if !u.eq_ignore_ascii_case(&acc.unit) => Err(field_err(
            Code::Validation,
            path,
            "money.unit_mismatch",
            "the amount is in another currency than this account",
        )),
        _ => Ok(()),
    }
}

/// The default box when none is named: the first active `cash` account by code, else the first
/// active account of any kind; `money.account_required` when the company has none.
pub async fn default_cash_acc(ctx: &Ctx) -> Result<CashAcc> {
    let mut first = st::find_one(
        ctx,
        APP,
        "cash_account",
        json!({ "active": true, "kind": "cash" }),
    )
    .await?;
    if first.is_none() {
        first = st::find_one(ctx, APP, "cash_account", json!({ "active": true })).await?;
    }
    cash_acc(ctx, first.and_then(|r| st::id_of(&r).ok()), "account_id").await
}

/// Balance (debit minus credit) of a ledger account in one unit, over counted entries.
pub async fn ledger_balance(ctx: &Ctx, account: Uuid, unit: Uuid) -> Result<i128> {
    let mut tx = sql::read_tx(ctx).await?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let row = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select coalesce(sum(l.debit_minor - l.credit_minor), 0)::text as b \
         from {l} l join {e} e on e.id = l.entry \
         where l.account = $1 and l.unit = $2 and e.state in {}",
        sql::COUNTED_STATES
    )))
    .bind(account)
    .bind(unit)
    .fetch_one(tx.conn())
    .await?;
    let s: String = sqlx::Row::try_get(&row, "b")?;
    tx.commit().await?;
    parse_minor(&s)
}

/// The base-unit value of one unit held on an account (debits less credits).
pub async fn ledger_base_balance(ctx: &Ctx, account: Uuid, unit: Uuid) -> Result<i128> {
    let mut tx = sql::read_tx(ctx).await?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let row = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select coalesce(sum(l.base_debit_minor - l.base_credit_minor), 0)::text as b \
         from {l} l join {e} e on e.id = l.entry \
         where l.account = $1 and l.unit = $2 and e.state in {}",
        sql::COUNTED_STATES
    )))
    .bind(account)
    .bind(unit)
    .fetch_one(tx.conn())
    .await?;
    let s: String = sqlx::Row::try_get(&row, "b")?;
    tx.commit().await?;
    parse_minor(&s)
}

/// Balance of a cash account (zero when it has no ledger account or unit yet).
pub async fn acc_balance(ctx: &Ctx, a: &CashAcc) -> Result<i128> {
    match (a.ledger, a.unit_id) {
        (Some(l), Some(u)) => ledger_balance(ctx, l, u).await,
        _ => Ok(0),
    }
}

/// Party names by id.
pub async fn party_names(ctx: &Ctx, ids: &[Uuid]) -> Result<HashMap<Uuid, String>> {
    let mut out = HashMap::new();
    if ids.is_empty() {
        return Ok(out);
    }
    let list: Vec<String> = ids.iter().map(Uuid::to_string).collect();
    let rows = st::list_all(
        ctx,
        "party",
        "party",
        Some(json!({ "id": { "in": list } })),
        &[],
    )
    .await?;
    for r in rows {
        out.insert(
            st::id_of(&r)?,
            st::str_of(&r, "name").unwrap_or("").to_string(),
        );
    }
    Ok(out)
}

/// Take the next number of `key`, falling back to the `payment` series when `key` has none.
pub async fn next_number(ctx: &Ctx, key: &str) -> Result<String> {
    match numbering::next(ctx, key).await {
        Ok(n) => Ok(n.text),
        Err(e)
            if key != "payment"
                && is_code(&e, Code::NotFound)
                && params_of(&e).iter().any(|(k, _)| k == "series") =>
        {
            Ok(numbering::next(ctx, "payment").await?.text)
        }
        Err(e) => Err(e),
    }
}

/// The base-unit amount of a line: the same number in the base unit, else `base_minor` from the
/// input, else `amount` at the company rate of `unit` in force on the document `date`.
pub async fn base_amount(
    ctx: &Ctx,
    input: &Value,
    unit_id: Uuid,
    unit: &str,
    base: Option<Uuid>,
    amount: i128,
) -> Result<i128> {
    Ok(
        crate::rates::resolve(ctx, input, unit_id, unit, base, amount)
            .await?
            .base_minor,
    )
}

/// The rate of `code` in force on `date` (`YYYY-MM-DD`) from the company rate rows
/// (`{code, rate, date?}`): the latest row dated on or before `date`, else the undated row.
pub fn rate_on(rows: &[Value], code: &str, date: &str) -> Option<Decimal> {
    rate_on_side(rows, code, date, None)
}

/// Like [`rate_on`], but a money changer keeps a buy and a sell rate (`buy_rate`, `sell_rate`, exam
/// row 11): `side` "buy" (we buy the currency) or "sell" takes that rate when the row has it, else
/// the plain `rate`.
pub fn rate_on_side(rows: &[Value], code: &str, date: &str, side: Option<&str>) -> Option<Decimal> {
    sarbast_posting::fx::rate_on_side(rows, code, date, side)
}

/// The money transfer model; `state` and `journal_entry` are written only by Rust.
pub const TRANSFER: sarbast_posting::records::Model = sarbast_posting::records::Model {
    app: "money",
    model: "transfer",
    engine_fields: &["state", "journal_entry"],
};
/// The cheque model; `status` and `payment` are written only by Rust.
pub const CHEQUE: sarbast_posting::records::Model = sarbast_posting::records::Model {
    app: "money",
    model: "cheque",
    engine_fields: &[
        "status",
        "payment",
        "endorsed_to",
        "endorse_payment",
        "held",
        "base_minor",
    ],
};
/// The cash count model; the computed fields are written only by Rust.
pub const CASH_COUNT: sarbast_posting::records::Model = sarbast_posting::records::Model {
    app: "money",
    model: "cash_count",
    engine_fields: &["expected_minor", "difference_minor", "journal_entry"],
};

/// The instalment plan model; written only by Rust.
pub const INSTALMENT_PLAN: sarbast_posting::records::Model = sarbast_posting::records::Model {
    app: "money",
    model: "instalment_plan",
    engine_fields: &["state"],
};
/// One instalment of a plan; written only by Rust.
pub const INSTALMENT: sarbast_posting::records::Model = sarbast_posting::records::Model {
    app: "money",
    model: "instalment",
    engine_fields: &[
        "state",
        "payment",
        "charge_entry",
        "paid_date",
        "charge_minor",
        "paid_part_minor",
    ],
};
/// One partial receipt of an instalment; written only by Rust.
pub const INSTALMENT_PART: sarbast_posting::records::Model = sarbast_posting::records::Model {
    app: "money",
    model: "instalment_part",
    engine_fields: &["state"],
};

/// A creditor's account that our debtors are asked to pay; written only by Rust.
pub const TRANSFER_REQUEST: sarbast_posting::records::Model = sarbast_posting::records::Model {
    app: "money",
    model: "transfer_request",
    engine_fields: &["state"],
};
/// One assign, deposit announcement or cancel on a request; written only by Rust.
pub const TRANSFER_ASSIGNMENT: sarbast_posting::records::Model = sarbast_posting::records::Model {
    app: "money",
    model: "transfer_assignment",
    engine_fields: &["state", "journal_entry", "source_id"],
};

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
