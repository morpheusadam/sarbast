//! The chart with balances (`sb_ledger.account.list`) and one account's ledger
//! (`sb_ledger.ledger.get`). Both read the journal with SQL over the counted states (SB-10), in
//! base-unit amounts.

use std::collections::HashMap;

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;
use uuid::Uuid;

use sarbast_posting::{Code, sql, st};

use crate::util::{self, debit_nature};

/// One account with its base-unit debit and credit sums over a date range.
#[derive(Debug, Clone)]
pub struct AccRow {
    pub id: Uuid,
    pub code: String,
    pub name: String,
    pub kind: String,
    pub parent: Option<Uuid>,
    pub is_group: bool,
    pub system_key: Option<String>,
    pub debit: i128,
    pub credit: i128,
}

impl AccRow {
    /// Balance in the account's natural sign: debit minus credit for assets and expenses, credit
    /// minus debit for the rest.
    pub fn balance(&self) -> i128 {
        if debit_nature(&self.kind) {
            self.debit - self.credit
        } else {
            self.credit - self.debit
        }
    }
}

fn num(row: &sqlx::postgres::PgRow, col: &str) -> i128 {
    row.get::<Option<String>, _>(col)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0)
}

/// Every live account with the sums of its own lines on entries dated within `[from, to]`
/// (either bound optional). Group accounts carry their own lines only; see [`rolled_up`].
pub async fn sums(ctx: &Ctx, from: Option<&str>, to: Option<&str>) -> Result<Vec<AccRow>> {
    sums_of(ctx, from, to, false).await
}

/// [`sums`] without the year closing entries (and their reversals), so the profit and loss of a
/// closed year still shows what was earned and spent.
pub async fn operating_sums(
    ctx: &Ctx,
    from: Option<&str>,
    to: Option<&str>,
) -> Result<Vec<AccRow>> {
    sums_of(ctx, from, to, true).await
}

async fn sums_of(
    ctx: &Ctx,
    from: Option<&str>,
    to: Option<&str>,
    skip_closing: bool,
) -> Result<Vec<AccRow>> {
    let mut tx = sql::read_tx(ctx).await?;
    let a = sql::table(ctx, "ledger", "account")?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select a.id, a.code, a.name, a.type::text as kind, a.parent, \
                coalesce(a.is_group, false) as is_group, a.system_key, \
                s.d::text as d, s.c::text as c \
         from {a} a left join ( \
           select l.account, sum(l.base_debit_minor) as d, sum(l.base_credit_minor) as c \
           from {l} l join {e} e on e.id = l.entry \
           where e.state in {states} and e.archived_at is null and l.archived_at is null \
             and ($1::date is null or e.\"date\" >= $1::date) \
             and ($2::date is null or e.\"date\" <= $2::date) \
             and (not $3::boolean or (e.purpose is distinct from 'closing' and not exists ( \
                   select 1 from {e} o where o.id = e.reverses and o.purpose = 'closing'))) \
           group by l.account) s on s.account = a.id \
         where a.archived_at is null \
         order by a.code",
        states = sql::COUNTED_STATES
    )))
    .bind(from)
    .bind(to)
    .bind(skip_closing)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(rows
        .iter()
        .map(|r| AccRow {
            id: r.get("id"),
            code: r.get::<Option<String>, _>("code").unwrap_or_default(),
            name: r.get::<Option<String>, _>("name").unwrap_or_default(),
            kind: r.get::<Option<String>, _>("kind").unwrap_or_default(),
            parent: r.get("parent"),
            is_group: r.get("is_group"),
            system_key: r.get("system_key"),
            debit: num(r, "d"),
            credit: num(r, "c"),
        })
        .collect())
}

/// The same rows with each account's sums including every descendant's (a group shows the total
/// of its subtree). Cycles in `parent` are cut.
pub fn rolled_up(rows: &[AccRow]) -> Vec<AccRow> {
    let index: HashMap<Uuid, usize> = rows.iter().enumerate().map(|(i, r)| (r.id, i)).collect();
    let mut out = rows.to_vec();
    for r in rows {
        let mut cur = r.parent;
        let mut hops = 0;
        while let Some(p) = cur {
            if p == r.id || hops > 64 {
                break;
            }
            let Some(&i) = index.get(&p) else { break };
            out[i].debit += r.debit;
            out[i].credit += r.credit;
            cur = rows[i].parent;
            hops += 1;
        }
    }
    out
}

/// `sb_ledger.account.list`: the chart as `Account[]`, balances to date, groups rolled up.
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let unit = util::base_unit(ctx).await?;
    let rows = rolled_up(&sums(ctx, None, None).await?);
    let hidden: Vec<Uuid> = st::list_all(
        ctx,
        "ledger",
        "account",
        Some(json!({ "active": false })),
        &["code"],
    )
    .await?
    .iter()
    .map(st::id_of)
    .collect::<Result<_>>()?;
    Ok(Value::Array(
        rows.iter()
            .map(|r| {
                json!({
                    "id": r.id,
                    "code": r.code,
                    "name": r.name,
                    "type": r.kind,
                    "parent_id": r.parent,
                    "is_group": r.is_group,
                    "system": r.system_key.is_some(),
                    "key": r.system_key,
                    "active": !hidden.contains(&r.id),
                    "balance": util::money(&unit, r.balance()),
                })
            })
            .collect(),
    ))
}

/// `sb_ledger.ledger.get {account_id}`: the lines of one account (and its descendants when it is a
/// group) in date order with a running balance in the account's natural sign.
pub async fn ledger(ctx: &Ctx, input: &Value) -> Result<Value> {
    let account_id = util::uuid_field(input, "account_id")?;
    let unit = util::base_unit(ctx).await?;
    let chart = sums(ctx, None, None).await?;
    let Some(acc) = chart.iter().find(|r| r.id == account_id) else {
        return Err(Code::NotFound.with(
            "account does not exist",
            &[("account_id", account_id.to_string())],
        ));
    };
    let debit_side = debit_nature(&acc.kind);
    // the account and every descendant
    let mut ids = vec![account_id];
    let mut i = 0;
    while i < ids.len() && ids.len() <= chart.len() {
        let p = ids[i];
        ids.extend(
            chart
                .iter()
                .filter(|r| r.parent == Some(p) && !ids.contains(&r.id))
                .map(|r| r.id)
                .collect::<Vec<_>>(),
        );
        i += 1;
    }

    let mut tx = sql::read_tx(ctx).await?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let inv = sql::table(ctx, "trade", "invoice")?;
    let pay = sql::table(ctx, "money", "payment")?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select e.\"date\"::text as d, coalesce(e.number, '') as number, \
                coalesce(e.source_kind, '') as source_kind, coalesce(e.purpose, '') as purpose, \
                e.reverses is not null as is_reversal, \
                coalesce(l.memo, e.memo, '') as memo, \
                l.base_debit_minor::text as dr, l.base_credit_minor::text as cr, \
                i.kind::text as inv_kind, i.number as inv_no, \
                p.kind::text as pay_kind, p.number as pay_no \
         from {l} l join {e} e on e.id = l.entry \
         left join {inv} i on i.journal_entry = e.id and i.archived_at is null \
         left join {pay} p on p.journal_entry = e.id and p.archived_at is null \
         where l.account = any($1) and e.state in {states} \
           and e.archived_at is null and l.archived_at is null \
         order by e.\"date\", e.number nulls first, e.id, l.seq",
        states = sql::COUNTED_STATES
    )))
    .bind(&ids)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;

    let mut running: i128 = 0;
    let mut out = Vec::with_capacity(rows.len());
    for r in &rows {
        let dr = num(r, "dr");
        let cr = num(r, "cr");
        running += if debit_side { dr - cr } else { cr - dr };
        let inv_kind: Option<String> = r.get("inv_kind");
        let pay_kind: Option<String> = r.get("pay_kind");
        let is_reversal: bool = r.get("is_reversal");
        let (doc_type, doc_no) = match (inv_kind, pay_kind) {
            (Some(k), _) if !is_reversal => (
                invoice_doc_type(&k),
                r.get::<Option<String>, _>("inv_no").unwrap_or_default(),
            ),
            (_, Some(k)) if !is_reversal => (
                payment_doc_type(&k),
                r.get::<Option<String>, _>("pay_no").unwrap_or_default(),
            ),
            _ => (
                source_doc_type(
                    r.get::<String, _>("source_kind").as_str(),
                    r.get::<String, _>("purpose").as_str(),
                ),
                r.get::<String, _>("number"),
            ),
        };
        out.push(json!({
            "date": r.get::<String, _>("d"),
            "doc_no": doc_no,
            "doc_type": doc_type,
            "memo": r.get::<String, _>("memo"),
            "debit": util::money(&unit, dr),
            "credit": util::money(&unit, cr),
            "balance": util::money(&unit, running),
        }));
    }
    Ok(Value::Array(out))
}

/// UI document type of an invoice kind.
pub fn invoice_doc_type(kind: &str) -> &'static str {
    match kind {
        "purchase" | "purchase_return" => "purchase",
        _ => "sale",
    }
}

/// UI document type of a payment kind.
pub fn payment_doc_type(kind: &str) -> &'static str {
    match kind {
        "receipt" => "receipt",
        _ => "payment",
    }
}

/// UI document type of an entry with no linked document, from its source kind and purpose.
pub fn source_doc_type(source_kind: &str, purpose: &str) -> &'static str {
    if let Some(model) = source_kind.strip_prefix("gold.") {
        return match model {
            "sale" => "gold_sale",
            "voucher" => "gold_voucher",
            _ => "gold",
        };
    }
    let k = source_kind.rsplit('.').next().unwrap_or("");
    match (k, purpose) {
        ("invoice", p) if p.contains("purchase") => "purchase",
        ("invoice", _) => "sale",
        ("payment", p) if p.contains("receipt") => "receipt",
        ("payment", _) => "payment",
        ("transfer", _) => "transfer",
        _ => "journal",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(id: u128, parent: Option<u128>, kind: &str, d: i128, c: i128) -> AccRow {
        AccRow {
            id: Uuid::from_u128(id),
            code: id.to_string(),
            name: id.to_string(),
            kind: kind.into(),
            parent: parent.map(Uuid::from_u128),
            is_group: parent.is_none(),
            system_key: None,
            debit: d,
            credit: c,
        }
    }

    #[test]
    fn groups_roll_up_their_subtree() {
        let rows = vec![
            row(1, None, "asset", 0, 0),
            row(2, Some(1), "asset", 0, 0),
            row(3, Some(2), "asset", 100, 30),
            row(4, Some(1), "asset", 5, 0),
        ];
        let up = rolled_up(&rows);
        assert_eq!(up[0].balance(), 75);
        assert_eq!(up[1].balance(), 70);
        assert_eq!(up[2].balance(), 70);
    }

    #[test]
    fn natural_sign_follows_type() {
        assert_eq!(row(1, None, "income", 10, 50).balance(), 40);
        assert_eq!(row(1, None, "expense", 10, 50).balance(), -40);
    }

    #[test]
    fn doc_types_map() {
        assert_eq!(source_doc_type("trade.invoice", "purchase"), "purchase");
        assert_eq!(source_doc_type("manual", ""), "journal");
        assert_eq!(source_doc_type("gold.sale", "sale"), "gold_sale");
        assert_eq!(source_doc_type("gold.voucher", "voucher"), "gold_voucher");
        assert_eq!(source_doc_type("gold.intake", "intake"), "gold");
        assert_eq!(invoice_doc_type("sale_return"), "sale");
        assert_eq!(payment_doc_type("receipt"), "receipt");
    }
}
