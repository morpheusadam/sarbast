//! Helpers shared by the setup capabilities: the company row, drafts, money accounts, members and
//! input parsing.

use serde_json::{Map, Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;
use uuid::Uuid;

use sarbast_posting::{Code, sql, st};
use sotun_store::Record;

pub use sarbast_ledger::util::{
    add_months, base_unit, fmt_date, money, month_start, parse_date, today,
};

/// A decimal column read as text, parsed to minor units (0 when empty).
pub fn num(row: &sqlx::postgres::PgRow, col: &str) -> i128 {
    row.get::<Option<String>, _>(col)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0)
}

/// The company row (there is at most one).
pub async fn company(ctx: &Ctx) -> Result<Option<Record>> {
    Ok(st::list(ctx, "setup", "company", None, &[], 1)
        .await?
        .into_iter()
        .next())
}

/// Count of documents and entries still in draft.
pub async fn draft_count(ctx: &Ctx) -> Result<i64> {
    let mut tx = sql::read_tx(ctx).await?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let pay = sql::table(ctx, "money", "payment")?;
    let row = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select (select count(*) from {e} where state = 'draft' and archived_at is null) \
              + (select count(*) from {inv} where state = 'draft' and archived_at is null) \
              + (select count(*) from {pay} where state = 'draft' and archived_at is null) as n"
    )))
    .fetch_one(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(row.get::<Option<i64>, _>("n").unwrap_or(0))
}

/// Accounts that hold money. With `cash_only`, only the `cash` system account and the accounts
/// of money cash accounts of kind `cash` (drawers); otherwise banks too.
pub async fn money_accounts(ctx: &Ctx, cash_only: bool) -> Result<Vec<Uuid>> {
    let mut tx = sql::read_tx(ctx).await?;
    let a = sql::table(ctx, "ledger", "account")?;
    let c = sql::table(ctx, "money", "cash_account")?;
    let (keys, kinds) = if cash_only {
        ("('cash')", "('cash')")
    } else {
        ("('cash','bank')", "('cash','bank')")
    };
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select a.id from {a} a where a.archived_at is null \
           and (a.system_key in {keys} \
                or a.id in (select c.account from {c} c \
                            where c.archived_at is null and c.kind::text in {kinds}))"
    )))
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(rows.iter().map(|r| r.get::<Uuid, _>("id")).collect())
}

/// One member of the workspace.
#[derive(Debug, Clone)]
pub struct Member {
    pub user_id: Uuid,
    pub email: String,
    pub display_name: String,
    pub roles: Vec<String>,
    pub active: bool,
}

impl Member {
    /// The name shown in the UI: the display name, else the e-mail address.
    pub fn name(&self) -> String {
        if self.display_name.trim().is_empty() {
            self.email.clone()
        } else {
            self.display_name.clone()
        }
    }
}

/// Members of the caller's workspace (`sotun.member.list`); when that call fails, only the caller
/// is returned.
pub async fn members(ctx: &Ctx) -> Vec<Member> {
    match read_members(ctx).await {
        Ok(m) if !m.is_empty() => m,
        _ => ctx
            .principal
            .user_id
            .map(|id| Member {
                user_id: id,
                email: String::new(),
                display_name: String::new(),
                roles: ctx.principal.roles.clone(),
                active: true,
            })
            .into_iter()
            .collect(),
    }
}

async fn read_members(ctx: &Ctx) -> Result<Vec<Member>> {
    let out = ctx
        .kernel()
        .execute(ctx.internal(), "sotun.member.list", json!({}))
        .await?;
    let text = |v: &Value, k: &str| v[k].as_str().unwrap_or_default().to_string();
    Ok(out["items"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| {
            Some(Member {
                user_id: m["user_id"].as_str()?.parse().ok()?,
                email: text(m, "email"),
                display_name: text(m, "display_name"),
                roles: m["roles"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|r| r.as_str().map(String::from))
                    .collect(),
                active: m["active"].as_bool().unwrap_or(false),
            })
        })
        .collect())
}

/// The object at `key`, else a validation error naming `key`.
pub fn object<'a>(input: &'a Value, key: &str) -> Result<&'a Map<String, Value>> {
    input.get(key).and_then(Value::as_object).ok_or_else(|| {
        Code::Validation.with(
            format!("`{key}` must be an object"),
            &[("field", key.to_string())],
        )
    })
}

/// A string field, trimmed; missing or null is empty.
pub fn text(o: &Map<String, Value>, key: &str) -> String {
    match o.get(key) {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

/// An integer sent as a JSON number or a numeric string.
pub fn int(o: &Map<String, Value>, key: &str) -> Option<i64> {
    match o.get(key)? {
        Value::Number(n) => n.as_i64(),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

/// A validation error on `field`.
pub fn invalid(field: &str, msg: impl Into<String>) -> sotun_types::Error {
    Code::Validation.with(msg, &[("field", field.to_string())])
}
