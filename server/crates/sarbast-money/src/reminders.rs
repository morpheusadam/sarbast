//! Instalment due reminders (L1): an opt-in rule (off by default) and a manual "send now" that
//! texts each customer once per instalment per due date through the SMS gateway trait of
//! sarbast-party (a fake that records only; nothing leaves the server). The rule rows and the
//! reminder rows are append-only; a reminder row is what makes a re-run send nothing twice.
use std::collections::HashSet;

use sarbast_party::smsgw::{self, SmsProvider};
use sarbast_posting::{Code, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::common::*;
use crate::instalments;

const DEFAULT_DAYS: i64 = 3;
const MAX_DAYS: i64 = 60;

/// The rule in force: `(enabled, days)`; off with 3 days when none was saved.
async fn rule_of(ctx: &Ctx) -> Result<(bool, i64)> {
    let rows = st::list_all(ctx, APP, "instalment_reminder_rule", None, &["-created_at"]).await?;
    Ok(rows.first().map_or((false, DEFAULT_DAYS), |r| {
        (
            st::bool_of(r, "enabled"),
            st::int_of(r, "days")
                .filter(|d| (1..=MAX_DAYS).contains(d))
                .unwrap_or(DEFAULT_DAYS),
        )
    }))
}

fn rule_ui(enabled: bool, days: i64) -> Value {
    json!({ "enabled": enabled, "days": days.to_string() })
}

/// `sb_money.reminder.settings` `{}`: the rule in force.
pub async fn settings(ctx: &Ctx, _input: &Value) -> Result<Value> {
    let (enabled, days) = rule_of(ctx).await?;
    Ok(rule_ui(enabled, days))
}

/// `sb_money.reminder.save` `{enabled, days}`: appends a new rule.
pub async fn save(ctx: &Ctx, input: &Value) -> Result<Value> {
    let enabled = input
        .get("enabled")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let days = match input.get("days") {
        None | Some(Value::Null) => DEFAULT_DAYS,
        _ => in_minor(input, "days")
            .and_then(|n| i64::try_from(n).ok())
            .filter(|d| (1..=MAX_DAYS).contains(d))
            .ok_or_else(|| {
                field_err(
                    Code::Validation,
                    "days",
                    "validation",
                    "give a whole number of days from 1 to 60",
                )
            })?,
    };
    let record = st::rec(json!({ "enabled": enabled, "days": days }));
    st::create(ctx, APP, "instalment_reminder_rule", &record, &[]).await?;
    Ok(rule_ui(enabled, days))
}

/// `sb_money.reminder.send` `{date?}`: one text per open instalment due from `date` up to the
/// days ahead of the rule, skipping those already reminded for that due date and customers with
/// no phone. Does nothing while the rule is off.
pub async fn send(ctx: &Ctx, input: &Value) -> Result<Value> {
    let (enabled, days) = rule_of(ctx).await?;
    if !enabled {
        return Ok(json!({ "enabled": false, "sent": 0, "already": 0, "no_phone": 0 }));
    }
    let on = in_date(ctx, input, "date").await?;
    let due = instalments::due(ctx, &json!({ "date": on, "days": days.to_string() })).await?;
    let done: HashSet<(String, String)> = st::list_all(ctx, APP, "instalment_reminder", None, &[])
        .await?
        .iter()
        .map(|r| {
            (
                st::uuid_of(r, "line")
                    .map(|u| u.to_string())
                    .unwrap_or_default(),
                st::str_of(r, "due_date").unwrap_or("").to_string(),
            )
        })
        .collect();
    let (mut sent, mut already, mut no_phone) = (0_i64, 0_i64, 0_i64);
    for item in due["upcoming"].as_array().into_iter().flatten() {
        let (Some(line), Some(party)) = (in_uuid(item, "id"), in_uuid(item, "party_id")) else {
            continue;
        };
        let due_date = item["due_date"].as_str().unwrap_or("").to_string();
        if done.contains(&(line.to_string(), due_date.clone())) {
            already += 1;
            continue;
        }
        let p = st::get(ctx, "party", "party", party).await?;
        let Some(phone) = st::str_of(&p, "phone")
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            no_phone += 1;
            continue;
        };
        // the shop edition only queues it, in the shop's own words: nothing is "sent" until a
        // panel or the user sends it
        if sarbast_party::sms_events::shop(ctx).await? {
            let number = item["invoice_number"].as_str().unwrap_or("");
            let minor = item["payable"]["minor"]
                .as_str()
                .and_then(|m| m.parse().ok())
                .unwrap_or(0);
            let unit = item["payable"]["unit"].as_str().unwrap_or("");
            if sarbast_party::sms_events::instalment(
                ctx, line, party, &due_date, number, minor, unit,
            )
            .await?
            {
                sent += 1;
            } else {
                already += 1;
            }
            continue;
        }
        let body = format!(
            "Reminder: instalment {} of invoice {} is due on {}: {} {}.",
            item["seq"].as_str().unwrap_or(""),
            item["invoice_number"].as_str().unwrap_or(""),
            due_date,
            item["payable"]["minor"].as_str().unwrap_or("0"),
            item["payable"]["unit"].as_str().unwrap_or(""),
        );
        let receipt = smsgw::provider().send(phone, &body).await?;
        let reminder = st::rec(json!({
            "line": line.to_string(),
            "party": party.to_string(),
            "due_date": due_date,
            "phone": phone,
            "body": body,
            "receipt": receipt,
            "sent_on": on,
        }));
        st::create(ctx, APP, "instalment_reminder", &reminder, &[]).await?;
        let log = st::rec(json!({
            "party": party.to_string(),
            "phone": phone,
            "body": body,
            "status": "sent",
            "sent_on": on,
        }));
        st::create(ctx, "party", "sms", &log, &[]).await?;
        sent += 1;
    }
    Ok(json!({ "enabled": true, "sent": sent, "already": already, "no_phone": no_phone }))
}
