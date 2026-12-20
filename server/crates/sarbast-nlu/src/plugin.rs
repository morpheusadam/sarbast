//! Kernel plugin: loads a snapshot of parties, items and accounts for the tenant and serves the
//! read-only `sb_assist.*` NLU tools. Not wired into `sarbast-server` here (shared file).

use crate::date::Date;
use crate::parse::Config;
use crate::resolve::*;
use crate::tools::{self, Nlu};
use serde_json::{Value, json};
use sotun_kernel::{CapabilityDescriptor, Ctx, Door, Manifest, Registrar, handler};
use sotun_types::Result;
use std::sync::Arc;

pub struct Plugin;

fn s(v: &Value, keys: &[&str]) -> String {
    keys.iter()
        .find_map(|k| v.get(*k).and_then(Value::as_str))
        .unwrap_or("")
        .to_string()
}
fn n(v: &Value, keys: &[&str]) -> i128 {
    keys.iter()
        .find_map(|k| {
            v.get(*k).and_then(|x| {
                x.as_str()
                    .and_then(|t| t.parse::<i128>().ok())
                    .or_else(|| x.as_i64().map(i128::from))
            })
        })
        .unwrap_or(0)
}

pub fn today() -> Date {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    Date::from_unix_days((secs / 86_400) as i64)
        .or_else(|| Date::new(2026, 1, 1))
        .expect("valid date")
}

async fn snapshot(ctx: &Ctx) -> Result<Snapshot> {
    let mut snap = Snapshot::default();
    let parties = sarbast_party::party::list(ctx, json!({})).await?;
    for r in parties.as_array().cloned().unwrap_or_default() {
        let name = s(&r, &["name"]);
        let phone = s(&r, &["phone"]);
        let tail: String = phone
            .chars()
            .rev()
            .take(4)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        snap.parties.push(Party {
            id: s(&r, &["id"]),
            kind: s(&r, &["kind"]),
            phone_tail: tail,
            balance_minor: n(&r, &["balance_minor", "balance"]),
            folds: folds_of(&[name.as_str(), s(&r, &["code"]).as_str()]),
            name,
        });
    }
    let items = sarbast_stock::item::list(ctx, json!({})).await?;
    for r in items.as_array().cloned().unwrap_or_default() {
        let name = s(&r, &["name"]);
        snap.items.push(Item {
            id: s(&r, &["id"]),
            code: s(&r, &["code"]),
            unit: s(&r, &["unit", "unit_code"]),
            sale_price_minor: n(&r, &["sale_price_minor", "sale_price", "price"]),
            folds: folds_of(&[name.as_str(), s(&r, &["code"]).as_str()]),
            name,
        });
    }
    let accts = sarbast_ledger::accounts::list(ctx).await?;
    for r in accts.as_array().cloned().unwrap_or_default() {
        let name = s(&r, &["name"]);
        snap.accounts.push(Account {
            id: s(&r, &["id"]),
            kind: s(&r, &["type", "kind"]),
            folds: folds_of(&[name.as_str()]),
            name,
        });
    }
    Ok(snap)
}

fn obj() -> Value {
    json!({"type": "object"})
}

impl sotun_kernel::Plugin for Plugin {
    fn manifest(&self) -> Manifest {
        Manifest {
            id: crate::ID.into(),
            version: env!("CARGO_PKG_VERSION").into(),
            title: "Assistant NLU tools".into(),
            depends_on: vec![],
        }
    }

    fn build(&self, r: &mut Registrar) -> Result<()> {
        register_tools(r)
    }
}
/// Registers the read-only NLU tools; the single  plugin (sarbast-aidraft) calls this.
pub fn register_tools(r: &mut Registrar) -> Result<()> {
    {
        // One allow-list per plugin instance: ids returned by find/parse are the only ones accepted.
        let nlu = Arc::new(Nlu::new(Config::new(today())));
        macro_rules! tool {
            ($name:expr, $title:expr, $desc:expr, $f:expr) => {{
                let nlu = nlu.clone();
                r.capability(
                    CapabilityDescriptor::query($name, $title, obj())
                        .describe($desc)
                        .expose(&[Door::Http, Door::Mcp, Door::Ai]),
                    handler(move |ctx: Ctx, input: Value| {
                        let nlu = nlu.clone();
                        async move {
                            let snap = snapshot(&ctx).await?;
                            let f: fn(&Nlu, &Snapshot, &Value) -> Value = $f;
                            Ok(f(&nlu, &snap, &input))
                        }
                    }),
                );
            }};
        }
        tool!(
            "sb_assist.text.parse",
            "Parse text",
            "Turn a sentence into draft fields; nothing is posted.",
            |n, s, i| n.text_parse(s, i)
        );
        tool!(
            "sb_assist.party.find",
            "Find party",
            "Fuzzy find customers and suppliers.",
            |n, s, i| n.party_find(s, i)
        );
        tool!(
            "sb_assist.item.find",
            "Find item",
            "Fuzzy find items.",
            |n, s, i| n.item_find(s, i)
        );
        tool!(
            "sb_assist.account.find",
            "Find account",
            "Fuzzy find ledger accounts.",
            |n, s, i| n.account_find(s, i)
        );
        tool!(
            "sb_assist.balance.get",
            "Party balance",
            "Balance of a party returned by party.find.",
            |n, s, i| n.balance_get(s, i)
        );
        {
            let nlu = nlu.clone();
            r.capability(
                CapabilityDescriptor::query("sb_assist.context.get", "Context", obj())
                    .describe("Today, currency, units and limits.")
                    .expose(&[Door::Http, Door::Mcp, Door::Ai]),
                handler(move |_ctx: Ctx, _input: Value| {
                    let nlu = nlu.clone();
                    async move { Ok(nlu.context_get("en", "standard")) }
                }),
            );
        }
        {
            let nlu = nlu.clone();
            r.capability(
                CapabilityDescriptor::query("sb_assist.report.run", "Run report", obj())
                    .describe("Run a named report (read only).")
                    .expose(&[Door::Http, Door::Mcp, Door::Ai]),
                handler(move |ctx: Ctx, input: Value| {
                    let nlu = nlu.clone();
                    async move {
                        let (rep, key, from, to, party, limit) = match tools::report_validate(&input) {
                            Ok(x) => x,
                            Err(e) => return Ok(e),
                        };
                        if let Some(p) = &party {
                            if let Err(e) = nlu.check_id(p, "sb_assist.party.find") {
                                return Ok(e);
                            }
                        }
                        let Some(key) = key else {
                            return Ok(tools::err("not_available", &format!("report `{rep}` is not available through the assistant yet"), json!({"report": ["sales_today", "sales_by_customer", "sales_by_item", "aged_receivables", "vat"]}), json!({"report": "sales_today"})));
                        };
                        let t = nlu.cfg.today.iso();
                        let inp = json!({"from": from.clone().unwrap_or(t.clone()), "to": to.unwrap_or(t), "party_id": party, "limit": limit});
                        let data = sarbast_trade::reports::run(&ctx, key, &inp).await?;
                        Ok(tools::ok(json!({"report": rep, "result": data}), "Read-only result."))
                    }
                }),
            );
        }
        Ok(())
    }
}
