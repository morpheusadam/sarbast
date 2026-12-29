//! Expenses and other income by reason (`sb_money.expense.*`): money leaves or enters a cash or
//! bank account against an expense or income account, and the reason is kept on the entry.

use std::collections::HashMap;

use sarbast_posting::{AccountRef, Code, EntryDraft, LineDraft, post_numbered, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::*;
use crate::payments::need_amount;

const EXPENSE_SOURCE: &str = "money.expense";
const INCOME_SOURCE: &str = "money.income";

/// The account used when none is chosen; made on first use.
pub(crate) async fn general_account(ctx: &Ctx, kind: &str) -> Result<Uuid> {
    let (key, code, name) = if kind == "income" {
        ("other_income", "4900", "Other income")
    } else {
        ("general_expense", "6900", "General expenses")
    };
    if let Some(a) = st::find_one(ctx, "ledger", "account", json!({ "system_key": key })).await? {
        return st::id_of(&a);
    }
    let taken = st::find_one(ctx, "ledger", "account", json!({ "code": code }))
        .await?
        .is_some();
    let code = if taken {
        key.to_string()
    } else {
        code.to_string()
    };
    let name = system_name(ctx, key, name).await;
    let rec = st::create(
        ctx,
        "ledger",
        "account",
        &st::rec(
            json!({ "code": code, "name": name, "type": kind, "system_key": key, "active": true }),
        ),
        &[],
    )
    .await?;
    st::id_of(&rec)
}

/// `sb_money.expense.save {kind, reason, account_id (cash or bank), amount_minor, date?,
/// ledger_account_id?, note?, base_minor?}`: post the expense or income and answer `{id, number}`.
async fn get_party(ctx: &Ctx, id: Option<Uuid>, field: &str) -> Result<sotun_store::Record> {
    let err = || {
        field_err(
            Code::Validation,
            field,
            "party.required",
            "choose a contact",
        )
    };
    st::get(ctx, "party", "party", id.ok_or_else(err)?)
        .await
        .map_err(|_| err())
}

/// `sb_money.party.transfer`: one contact pays another through us (a hawale between contacts):
/// the payer's balance moves in their favour and the payee's against, both in the base unit.
pub async fn party_transfer(ctx: &Ctx, input: &Value) -> Result<Value> {
    sotun_engine::unit(ctx, party_transfer_in_unit(ctx, input)).await
}

async fn party_transfer_in_unit(ctx: &Ctx, input: &Value) -> Result<Value> {
    let from = get_party(ctx, in_uuid(input, "from_party_id"), "from_party_id").await?;
    let to = get_party(ctx, in_uuid(input, "to_party_id"), "to_party_id").await?;
    let (from_id, to_id) = (st::id_of(&from)?, st::id_of(&to)?);
    if from_id == to_id {
        return Err(field_err(
            Code::Validation,
            "to_party_id",
            "validation",
            "the payer and the payee must differ",
        ));
    }
    let amount = need_amount(input)?;
    sarbast_posting::limits::check_amount(ctx, amount).await?;
    let date = in_date(ctx, input, "date").await?;
    let base = base_unit(ctx).await?.ok_or_else(|| {
        field_err(
            Code::Validation,
            "amount_minor",
            "validation",
            "the company has no base unit",
        )
    })?;
    let code = Units::default().code(ctx, base).await?;
    let side = |p: &sotun_store::Record| {
        if st::str_of(p, "kind") == Some("supplier") {
            AccountRef::key("ap")
        } else {
            AccountRef::key("ar")
        }
    };
    let note = in_str(input, "note").unwrap_or("");
    let mut lines = vec![
        LineDraft::dr(side(&to), &code, amount)
            .with_base(amount)
            .party(to_id),
        LineDraft::cr(side(&from), &code, amount)
            .with_base(amount)
            .party(from_id),
    ];
    if !note.is_empty() {
        lines = lines.into_iter().map(|l| l.memo(note)).collect();
    }
    let key = ctx
        .idempotency_key
        .clone()
        .unwrap_or_else(|| Uuid::now_v7().to_string());
    let entry = post_numbered(
        ctx,
        EntryDraft {
            date,
            memo: in_str(input, "reason")
                .unwrap_or("party transfer")
                .to_string(),
            source_kind: "money.party_transfer".into(),
            source_id: key,
            purpose: "transfer".into(),
            number: None,
            lines,
            ..Default::default()
        },
        "journal",
    )
    .await?;
    Ok(json!({ "id": entry.id, "number": entry.number.unwrap_or_default() }))
}

pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    // one transaction: the number, the entry and its lines commit together or not at all
    sotun_engine::unit(ctx, save_in_unit(ctx, input)).await
}

async fn save_in_unit(ctx: &Ctx, input: &Value) -> Result<Value> {
    let kind = in_str(input, "kind").unwrap_or("expense");
    if kind != "expense" && kind != "income" {
        return Err(field_err(
            Code::Validation,
            "kind",
            "validation",
            "kind must be expense or income",
        ));
    }
    let reason = in_str(input, "reason").ok_or_else(|| {
        field_err(
            Code::Validation,
            "reason",
            "validation",
            "a reason is needed",
        )
    })?;
    // on credit: no box or bank, the amount is owed to (or by) a contact (exam 80)
    let credit_party = if in_uuid(input, "account_id").is_none() {
        in_uuid(input, "party_id")
    } else {
        None
    };
    let doc_rate;
    // a box paying out (FLOW-1.6): (chart account, unit, base unit) so the box gives up its cost
    let mut box_relief: Option<(Uuid, Uuid, Option<Uuid>)> = None;
    let (ledger, unit_code, amount, base_minor, party_id) = if let Some(pid) = credit_party {
        let p = get_party(ctx, Some(pid), "party_id").await?;
        let amount = need_amount(input)?;
        let base = base_unit(ctx).await?.ok_or_else(|| {
            field_err(
                Code::Validation,
                "party_id",
                "validation",
                "the company has no base unit",
            )
        })?;
        // told in the currency the contact is owed in (`unit` / `unit_id`), else the base unit;
        // the base value is frozen once (typed, rate, or the company rate table of the date)
        let unit_id = crate::cash_accounts::unit_input(ctx, input)
            .await?
            .unwrap_or(base);
        let code = Units::default().code(ctx, unit_id).await?;
        let frozen = crate::rates::resolve(ctx, input, unit_id, &code, Some(base), amount).await?;
        let base_minor = frozen.base_minor;
        doc_rate = frozen.doc_rate(&code);
        let key = if kind == "expense" { "ap" } else { "ar" };
        (
            AccountRef::key(key),
            code,
            amount,
            base_minor,
            Some(st::id_of(&p)?),
        )
    } else {
        let cash = cash_acc(ctx, in_uuid(input, "account_id"), "account_id").await?;
        let ledger = cash.ledger_or("account_id")?;
        let unit_id = cash.unit_or()?;
        let amount = need_amount(input)?;
        let base = base_unit(ctx).await?;
        let frozen = crate::rates::resolve(ctx, input, unit_id, &cash.unit, base, amount).await?;
        let base_minor = frozen.base_minor;
        doc_rate = frozen.doc_rate(&cash.unit);
        box_relief = Some((ledger, unit_id, base));
        (
            AccountRef::Id(ledger),
            cash.unit.clone(),
            amount,
            base_minor,
            None,
        )
    };
    sarbast_posting::limits::check_amount(ctx, base_minor).await?;
    let date = in_date(ctx, input, "date").await?;
    let other = match in_uuid(input, "ledger_account_id") {
        Some(id) => {
            let a = st::get(ctx, "ledger", "account", id).await?;
            if st::str_of(&a, "type") != Some(kind) {
                return Err(field_err(
                    Code::Validation,
                    "ledger_account_id",
                    "validation",
                    "the account type does not match",
                ));
            }
            id
        }
        None => general_account(ctx, kind).await?,
    };
    let note = in_str(input, "note").unwrap_or("");
    // correcting a cost: the old entry is reversed in the same unit of work
    if let Some(old) = in_uuid(input, "replaces") {
        crate::shop_expense::replace(ctx, old).await?;
    }
    let tag = |l: LineDraft| match party_id {
        Some(p) => l.party(p),
        None => l,
    };
    let other = AccountRef::Id(other);
    let (mut lines, source) = if kind == "expense" {
        let mut v = vec![LineDraft::dr(other, &unit_code, amount).with_base(base_minor)];
        if let Some((acct, unit_id, base)) = box_relief {
            // a foreign box gives up the money at its carrying cost; the difference to the
            // document value is the realised exchange gain or loss
            let base_code = match base {
                Some(u) => Units::default().code(ctx, u).await?,
                None => String::new(),
            };
            v.extend(
                crate::exchange::relieve(
                    ctx, acct, unit_id, &unit_code, amount, base_minor, base, &base_code,
                )
                .await?,
            );
        } else {
            v.push(tag(
                LineDraft::cr(ledger, &unit_code, amount).with_base(base_minor)
            ));
        }
        (v, EXPENSE_SOURCE)
    } else {
        (
            vec![
                tag(LineDraft::dr(ledger, &unit_code, amount).with_base(base_minor)),
                LineDraft::cr(other, &unit_code, amount).with_base(base_minor),
            ],
            INCOME_SOURCE,
        )
    };
    if !note.is_empty() {
        lines = lines.into_iter().map(|l| l.memo(note)).collect();
    }
    let key = ctx
        .idempotency_key
        .clone()
        .unwrap_or_else(|| Uuid::now_v7().to_string());
    let entry = post_numbered(
        ctx,
        EntryDraft {
            date,
            memo: reason.to_string(),
            source_kind: source.into(),
            source_id: key,
            purpose: kind.into(),
            number: None,
            lines,
            rate: doc_rate,
        },
        "journal",
    )
    .await?;
    crate::shop_expense::keep_details(ctx, entry.id, input).await?;
    if let Some(old) = in_uuid(input, "replaces") {
        crate::shop_expense::move_files(ctx, old, entry.id).await?;
    }
    Ok(json!({ "id": entry.id, "number": entry.number.unwrap_or_default() }))
}

/// `sb_money.expense.list {from?, to?}`: posted expenses and income, newest first. A reversed
/// entry stays listed with `status: "reversed"`.
pub async fn list(ctx: &Ctx, input: &Value) -> Result<Value> {
    let mut filter = serde_json::Map::new();
    filter.insert(
        "source_kind".into(),
        json!({ "in": [EXPENSE_SOURCE, INCOME_SOURCE] }),
    );
    let mut date = serde_json::Map::new();
    if let Some(d) = in_str(input, "from") {
        date.insert("gte".into(), json!(d));
    }
    if let Some(d) = in_str(input, "to") {
        date.insert("lte".into(), json!(d));
    }
    if !date.is_empty() {
        filter.insert("date".into(), Value::Object(date));
    }
    let entries = st::list_all(
        ctx,
        "ledger",
        "journal_entry",
        Some(Value::Object(filter)),
        &["-date", "-number"],
    )
    .await?;
    let mut ledger_names = HashMap::new();
    for a in st::list_all(ctx, "ledger", "account", None, &[]).await? {
        ledger_names.insert(
            st::id_of(&a)?,
            st::str_of(&a, "name").unwrap_or("").to_string(),
        );
    }
    let mut cash_names = HashMap::new();
    for a in st::list_all(ctx, APP, "cash_account", None, &[]).await? {
        if let Some(l) = st::uuid_of(&a, "account") {
            cash_names.insert(l, st::str_of(&a, "name").unwrap_or("").to_string());
        }
    }
    let base_code = match base_unit(ctx).await? {
        Some(u) => Units::default().code(ctx, u).await?,
        None => String::new(),
    };
    let mut units = Units::default();
    let mut out = Vec::with_capacity(entries.len());
    for e in &entries {
        let id = st::id_of(e)?;
        let income = st::str_of(e, "source_kind") == Some(INCOME_SOURCE);
        let lines = st::list_all(
            ctx,
            "ledger",
            "journal_line",
            Some(json!({ "entry": id.to_string() })),
            &["seq"],
        )
        .await?;
        // an expense debits its account first; income credits its account second
        let (Some(first), Some(second)) = (lines.first(), lines.get(1)) else {
            continue;
        };
        let (other, cash) = if income {
            (second, first)
        } else {
            (first, second)
        };
        let side = if income { "credit" } else { "debit" };
        let unit = match st::uuid_of(other, "unit") {
            Some(u) => units.code(ctx, u).await?,
            None => String::new(),
        };
        let name = |l: &sotun_store::Record, map: &HashMap<Uuid, String>| {
            st::uuid_of(l, "account")
                .and_then(|a| map.get(&a).cloned())
                .unwrap_or_default()
        };
        out.push(json!({
            "id": id,
            "number": st::str_of(e, "number").unwrap_or(""),
            "date": st::str_of(e, "date").unwrap_or(""),
            "kind": if income { "income" } else { "expense" },
            "reason": st::str_of(e, "memo").unwrap_or(""),
            "note": st::str_of(other, "memo").unwrap_or(""),
            "account_name": name(other, &ledger_names),
            "cash_name": name(cash, &cash_names),
            "amount": money(&unit, st::minor_of(other, &format!("{side}_minor"))),
            "base": money(&base_code, st::minor_of(other, &format!("base_{side}_minor"))),
            "status": st::str_of(e, "state").unwrap_or("posted"),
        }));
    }
    Ok(Value::Array(out))
}
