//! Adding and editing cash boxes and bank accounts (`sb_money.account.save`).

use std::collections::HashMap;

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use sarbast_posting::{AccountRef, Code, EntryDraft, LineDraft, keys, post_numbered, sql, st};

use crate::common::{
    APP, Units, acc_balance, base_unit, cash_acc, cash_acc_of, field_err, in_date, in_minor,
    in_str, in_uuid, ledger_base_balance, money,
};

/// `source_kind` of the entry that brings an account to a typed balance.
const BALANCE_SOURCE: &str = "money.balance";

/// The unit a box is kept in: `unit_id` as a uuid or as a unit code (`USD`). Absent means "not
/// given" (the caller falls back to the base unit); a value that is neither a known id nor a known
/// code is a field error, never a silent fall-back to the base unit (finding A2).
pub(crate) async fn unit_input(ctx: &Ctx, input: &Value) -> Result<Option<uuid::Uuid>> {
    let Some(raw) = in_str(input, "unit_id").or_else(|| in_str(input, "unit")) else {
        return Ok(None);
    };
    let bad = || {
        field_err(
            Code::Validation,
            "unit_id",
            "validation",
            "unknown currency",
        )
    };
    if let Some(id) = in_uuid(input, "unit_id") {
        return Ok(Some(id));
    }
    let code = raw.to_uppercase();
    let hit = st::find_one(ctx, "ledger", "unit", json!({ "code": code }))
        .await?
        .ok_or_else(bad)?;
    Ok(Some(st::id_of(&hit)?))
}

/// Copies the optional bank, open date and hide-in-vouchers inputs into `body` (only those given).
fn extras(input: &Value, body: &mut Value) -> Result<()> {
    if input.get("bank").is_some() {
        body["bank"] = json!(in_str(input, "bank").unwrap_or(""));
    }
    if let Some(d) = in_str(input, "open_date") {
        let d = sarbast_posting::posting::check_date(d)
            .map_err(|_| field_err(Code::Validation, "open_date", "validation", "bad date"))?;
        body["open_date"] = json!(d);
    }
    if let Some(d) = input.get("description").and_then(Value::as_str) {
        body["description"] = json!(d.trim());
    }
    if let Some(h) = input.get("hide_in_vouchers").and_then(Value::as_bool) {
        body["hide_in_vouchers"] = json!(h);
    }
    if let Some(c) = in_str(input, "class") {
        if !["asset", "liability", "equity", "income", "expense"].contains(&c) {
            let why = "asset, liability, equity, income or expense";
            return Err(field_err(Code::Validation, "class", "validation", why));
        }
        // a label of the list only: the chart line of a box or bank stays an asset
        body["class"] = json!(c);
    }
    if let Some(c) = input.get("category").and_then(Value::as_str) {
        body["category"] = json!(c.trim());
    }
    Ok(())
}

/// The code typed for account `own`, refused when another account has it.
async fn typed_code(ctx: &Ctx, input: &Value, own: Option<Uuid>) -> Result<Option<String>> {
    let Some(code) = in_str(input, "code") else {
        return Ok(None);
    };
    let other = st::find_one(ctx, APP, "cash_account", json!({ "code": code })).await?;
    if other.is_some_and(|r| st::id_of(&r).ok() != own) {
        return Err(field_err(
            Code::Validation,
            "code",
            "account.code_taken",
            "another account has this code",
        ));
    }
    Ok(Some(code.to_string()))
}

/// The first free code beside the system cash or bank account, in the chart and in the list.
pub async fn free_code(ctx: &Ctx, kind: &str) -> Result<String> {
    let mut taken = std::collections::HashSet::new();
    for (app, model) in [("ledger", "account"), (APP, "cash_account")] {
        for r in st::list_all(ctx, app, model, None, &[]).await? {
            taken.extend(st::str_of(&r, "code").map(str::to_string));
        }
    }
    let prefix = if kind == "cash" { "11" } else { "12" };
    Ok((1..)
        .map(|n| format!("{prefix}{n:02}"))
        .find(|c| !taken.contains(c))
        .unwrap_or_default())
}

/// Post what is missing between the books and the `balance` typed for an account, against the
/// opening balance (equity). Nothing is posted when they agree.
async fn set_balance(ctx: &Ctx, id: Uuid, input: &Value) -> Result<()> {
    if input.get("balance").is_none_or(Value::is_null) {
        return Ok(());
    }
    let bad = |why: &str| field_err(Code::Validation, "balance", "validation", why);
    let want = in_minor(input, "balance").ok_or_else(|| bad("a whole amount is needed"))?;
    // no entry may land between reading the balance and posting the difference
    sql::hold_books(ctx, true).await?;
    let acc = cash_acc(ctx, Some(id), "id").await?;
    let (ledger, unit) = (acc.ledger_or("id")?, acc.unit_or()?);
    let held = acc_balance(ctx, &acc).await?;
    let diff = want - held;
    if diff == 0 {
        return Ok(());
    }
    let amount = diff.abs();
    let base = base_unit(ctx).await?;
    let mut rate = None;
    let value = if diff < 0 && held >= amount && base.is_some_and(|b| b != unit) {
        // foreign money leaves at the value it was booked at
        (ledger_base_balance(ctx, ledger, unit).await? * amount / held).max(1)
    } else {
        let frozen = crate::rates::resolve(ctx, input, unit, &acc.unit, base, amount).await?;
        rate = frozen.doc_rate(&acc.unit);
        frozen.base_minor
    };
    sarbast_posting::limits::check_amount(ctx, value).await?;
    let (own, equity) = (
        AccountRef::Id(ledger),
        AccountRef::key(keys::OPENING_BALANCE),
    );
    let (dr, cr) = if diff > 0 {
        (own, equity)
    } else {
        (equity, own)
    };
    let lines = vec![
        LineDraft::dr(dr, &acc.unit, amount).with_base(value),
        LineDraft::cr(cr, &acc.unit, amount).with_base(value),
    ];
    post_numbered(
        ctx,
        EntryDraft {
            date: in_date(ctx, input, "date").await?,
            memo: format!("Balance of {}", acc.name),
            source_kind: BALANCE_SOURCE.into(),
            source_id: Uuid::now_v7().to_string(),
            purpose: "opening".into(),
            number: None,
            lines,
            rate,
        },
        "journal",
    )
    .await?;
    Ok(())
}

/// How often each account was used.
#[derive(Default)]
pub(crate) struct Uses {
    /// (chart line, unit) -> (journal lines, expenses): two boxes may share one chart line
    pub lines: HashMap<(Uuid, Uuid), (i64, i64)>,
    /// cash account -> receipts and payments in force
    pub payments: HashMap<Uuid, i64>,
}

pub(crate) async fn uses(ctx: &Ctx) -> Result<Uses> {
    let t = |app: &str, m: &str| sql::table(ctx, app, m);
    let lines = format!(
        "select l.account, l.unit, count(*), \
         count(distinct e.id) filter (where e.source_kind = 'money.expense' and e.state = 'posted') \
         from {l} l join {e} e on e.id = l.entry \
         where l.archived_at is null and e.archived_at is null and e.state in {states} \
           and l.account is not null and l.unit is not null \
           and l.account in (select account from {c} where archived_at is null) \
         group by l.account, l.unit",
        l = t("ledger", "journal_line")?,
        e = t("ledger", "journal_entry")?,
        c = t(APP, "cash_account")?,
        states = sql::COUNTED_STATES,
    );
    let payments = format!(
        "select cash_account, count(*) from {p} where archived_at is null \
         and cash_account is not null and state in ('posted', 'pending') group by cash_account",
        p = t(APP, "payment")?,
    );
    let mut tx = sql::read_tx(ctx).await?;
    let lines: Vec<(Uuid, Uuid, i64, i64)> = sqlx::query_as(sqlx::AssertSqlSafe(lines))
        .fetch_all(tx.conn())
        .await?;
    let payments: Vec<(Uuid, i64)> = sqlx::query_as(sqlx::AssertSqlSafe(payments))
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    Ok(Uses {
        lines: lines
            .into_iter()
            .map(|(a, u, moves, expenses)| ((a, u), (moves, expenses)))
            .collect(),
        payments: payments.into_iter().collect(),
    })
}

/// `sb_money.account.report {from?, to?}` -> `{rows}`: every active cash box and bank with what it
/// held before the period, what came in and went out, and what it holds at the end.
pub async fn report(ctx: &Ctx, input: &Value) -> Result<Value> {
    let day = |k: &str| match in_str(input, k) {
        Some(d) => sarbast_posting::posting::check_date(d)
            .map_err(|_| field_err(Code::Validation, k, "validation", "bad date")),
        None => Ok(String::new()),
    };
    let (from, to) = (day("from")?, day("to")?);
    let q = format!(
        "select l.account, l.unit, \
         coalesce(sum(l.debit_minor - l.credit_minor) filter (where e.\"date\" < nullif($1, '')::date), 0)::text, \
         coalesce(sum(l.debit_minor) filter (where $1 = '' or e.\"date\" >= nullif($1, '')::date), 0)::text, \
         coalesce(sum(l.credit_minor) filter (where $1 = '' or e.\"date\" >= nullif($1, '')::date), 0)::text \
         from {l} l join {e} e on e.id = l.entry \
         where l.archived_at is null and e.archived_at is null and e.state in {states} \
           and l.account is not null and l.unit is not null \
           and ($2 = '' or e.\"date\" <= nullif($2, '')::date) \
           and l.account in (select account from {c} where archived_at is null) \
         group by l.account, l.unit",
        l = sql::table(ctx, "ledger", "journal_line")?,
        e = sql::table(ctx, "ledger", "journal_entry")?,
        c = sql::table(ctx, APP, "cash_account")?,
        states = sql::COUNTED_STATES,
    );
    let mut tx = sql::read_tx(ctx).await?;
    let sums: Vec<(Uuid, Uuid, String, String, String)> = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .bind(&from)
        .bind(&to)
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    let mut by_key = HashMap::new();
    for (account, unit, opening, debit, credit) in sums {
        let sums = [&opening, &debit, &credit].map(|s| crate::common::parse_minor(s));
        by_key.insert((account, unit), sums);
    }
    let base = base_unit(ctx).await?;
    let mut units = Units::default();
    let mut rows = Vec::new();
    let active = Some(json!({ "active": true }));
    for r in st::list_all(ctx, APP, "cash_account", active, &["code"]).await? {
        let a = cash_acc_of(ctx, &r, base, &mut units).await?;
        let sums = a.ledger.zip(a.unit_id).and_then(|k| by_key.remove(&k));
        let (opening, debit, credit) = match sums {
            Some([o, d, c]) => (o?, d?, c?),
            None => (0, 0, 0),
        };
        rows.push(json!({
            "id": a.id,
            "code": st::str_of(&r, "code").unwrap_or(""),
            "name": a.name,
            "class": st::str_of(&r, "class").unwrap_or("asset"),
            "currency": a.unit,
            "opening": money(&a.unit, opening),
            "debit": money(&a.unit, debit),
            "credit": money(&a.unit, credit),
            "balance": money(&a.unit, opening + debit - credit),
        }));
    }
    Ok(json!({ "rows": rows }))
}

/// `sb_money.account.save {id?, name, kind, code?, class?, category?, balance?, rate?, account_no?,
/// branch?, bank?, open_date?, hide_in_vouchers?, unit_id?, active?}`.
///
/// A new account gets its own asset account in the chart, next to the system cash or bank account.
/// Kind and currency are fixed afterwards, and an account holding money cannot be hidden.
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    let name = in_str(input, "name").ok_or_else(|| {
        field_err(
            Code::Validation,
            "name",
            "account.name_required",
            "a name is needed",
        )
    })?;
    let account_no = in_str(input, "account_no").unwrap_or("");
    let branch = in_str(input, "branch").unwrap_or("");
    let active = input["active"].as_bool().unwrap_or(true);

    if let Some(id) = in_uuid(input, "id") {
        set_balance(ctx, id, input).await?;
        let current = st::get(ctx, APP, "cash_account", id).await?;
        if !active {
            let acc = cash_acc(ctx, Some(id), "id").await?;
            if acc_balance(ctx, &acc).await? != 0 {
                return Err(field_err(
                    Code::Validation,
                    "active",
                    "account.has_balance",
                    "the account still holds money",
                ));
            }
        }
        let version = st::int_of(&current, "version").unwrap_or(0);
        let mut patch =
            json!({ "name": name, "account_no": account_no, "branch": branch, "active": active });
        extras(input, &mut patch)?;
        if let Some(code) = typed_code(ctx, input, Some(id)).await? {
            patch["code"] = json!(code);
        }
        let patch = st::rec(patch);
        st::update(ctx, APP, "cash_account", id, version, &patch, &[]).await?;
        // the chart line made for this account carries the same name
        if let Some(ledger) = st::uuid_of(&current, "account") {
            let line = st::get(ctx, "ledger", "account", ledger).await?;
            if st::str_of(&line, "system_key").is_none() {
                let version = st::int_of(&line, "version").unwrap_or(0);
                let patch = st::rec(json!({ "name": name }));
                st::update(ctx, "ledger", "account", ledger, version, &patch, &[]).await?;
            }
        }
        return Ok(json!({ "id": id }));
    }

    let kind = in_str(input, "kind").unwrap_or("cash");
    if kind != "cash" && kind != "bank" {
        return Err(field_err(
            Code::Validation,
            "kind",
            "validation",
            "cash or bank",
        ));
    }
    let unit = match unit_input(ctx, input).await? {
        Some(u) => Some(u),
        None => base_unit(ctx).await?,
    };

    // place the chart line beside the system cash / bank account
    let chart = st::list_all(ctx, "ledger", "account", None, &["code"]).await?;
    let parent = chart
        .iter()
        .find(|r| st::str_of(r, "system_key") == Some(kind))
        .and_then(|r| st::uuid_of(r, "parent"));
    let own_code = typed_code(ctx, input, None).await?;
    let code = free_code(ctx, kind).await?;
    let line = st::create(
        ctx,
        "ledger",
        "account",
        &st::rec(json!({
            "code": code, "name": name, "type": "asset", "parent": parent,
            "is_group": false, "active": true,
        })),
        &[],
    )
    .await?;
    let mut rec = json!({
        "code": own_code.unwrap_or(code), "name": name, "kind": kind, "unit": unit,
        "account": st::id_of(&line)?, "account_no": account_no, "branch": branch, "active": true,
    });
    extras(input, &mut rec)?;
    let rec = st::rec(rec);
    let saved = st::create(ctx, APP, "cash_account", &rec, &[]).await?;
    let id = st::id_of(&saved)?;
    set_balance(ctx, id, input).await?;
    Ok(json!({ "id": id }))
}

/// `sb_money.account.delete {id}`: removes a cash box or bank that no entry and no document ever
/// named, together with the chart line made for it. Anything else is only ever switched off.
pub async fn delete(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = in_uuid(input, "id").ok_or_else(|| {
        field_err(
            Code::Validation,
            "id",
            "validation",
            "choose a cash box or bank",
        )
    })?;
    // holding the books alone: a posting under way is seen by the check below, and a later one
    // finds the account gone
    sql::hold_books(ctx, true).await?;
    let current = st::get(ctx, APP, "cash_account", id).await?;
    let line = match st::uuid_of(&current, "account") {
        Some(ledger) => Some(st::get(ctx, "ledger", "account", ledger).await?),
        None => None,
    };
    // the box the books were opened with is what entries without a chosen box fall back to
    if line
        .as_ref()
        .is_some_and(|l| st::str_of(l, "system_key").is_some())
    {
        return Err(field_err(
            Code::Validation,
            "id",
            "account.builtin",
            "this account came with the books, so it can only be switched off",
        ));
    }
    let t = |app: &str, m: &str| sql::table(ctx, app, m);
    // $1 is the box, $2 its chart line
    let q = format!(
        "select exists (select 1 from {entry} where account = $2 \
         union all select 1 from {draft} where lines::text like '%' || $2::text || '%' \
         union all select 1 from {payment} where cash_account = $1 \
         union all select 1 from {transfer} where from_account = $1 or to_account = $1 \
         union all select 1 from {count} where cash_account = $1 \
         union all select 1 from {statement} where cash_account = $1 \
         union all select 1 from {provider} where cash_account = $1 \
         union all select 1 from {terminal} where cash_account = $1)",
        entry = t("ledger", "journal_line")?,
        draft = t("ledger", "journal_draft")?,
        payment = t(APP, "payment")?,
        transfer = t(APP, "transfer")?,
        count = t(APP, "cash_count")?,
        statement = t(APP, "statement_line")?,
        provider = t(APP, "pay_provider")?,
        terminal = t(APP, "pos_terminal")?,
    );
    let mut tx = sql::read_tx(ctx).await?;
    let (used,): (bool,) = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .bind(id)
        .bind(line.as_ref().map(st::id_of).transpose()?)
        .fetch_one(tx.conn())
        .await?;
    tx.commit().await?;
    if used {
        return Err(field_err(
            Code::Validation,
            "id",
            "account.used",
            "this account was used, so it can only be switched off",
        ));
    }
    st::delete(ctx, APP, "cash_account", id, st::version_of(&current)).await?;
    if let Some(l) = line {
        st::delete(ctx, "ledger", "account", st::id_of(&l)?, st::version_of(&l)).await?;
    }
    Ok(json!({ "ok": true }))
}
