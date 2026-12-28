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

/// Today on the calendar of the caller's shop, asked at every call: the server runs for weeks.
async fn today(ctx: &Ctx) -> Result<Date> {
    let day = sarbast_posting::clock::today(ctx).await?;
    let mut parts = day.split('-').filter_map(|x| x.parse::<i64>().ok());
    let (y, m, d) = (parts.next(), parts.next(), parts.next());
    y.zip(m)
        .zip(d)
        .and_then(|((y, m), d)| Date::new(y as _, m as _, d as _))
        .ok_or_else(|| sotun_types::Error::internal().detail(format!("bad day `{day}`")))
}

/// The three lists the tools read. Each one is loaded through the capability a person would call
/// directly, with the caller's own identity, so the assistant can never read more than the API.
#[derive(Clone, Copy, PartialEq)]
enum Src {
    Parties,
    Items,
    Accounts,
}

impl Src {
    fn cap(self) -> &'static str {
        match self {
            Src::Parties => "sb_party.party.list",
            Src::Items => "sb_stock.item.list",
            Src::Accounts => "sb_ledger.account.list",
        }
    }
}

/// The normal "not allowed" answer of a tool; nothing is leaked about the data behind it.
fn not_allowed(what: &str) -> Value {
    tools::err(
        "not_allowed",
        &format!("you are not allowed to read {what}, so the assistant cannot use it for you"),
        json!({"permission": what}),
        json!({}),
    )
}

fn is_denied(e: &sotun_types::Error) -> bool {
    e.status == 403
}

/// Loads one list for the caller: `Ok(None)` when the caller may not read it.
async fn load(ctx: &Ctx, src: Src) -> Result<Option<Vec<Value>>> {
    match ctx
        .kernel()
        .execute(ctx.clone(), src.cap(), json!({}))
        .await
    {
        Ok(v) => Ok(Some(v.as_array().cloned().unwrap_or_default())),
        Err(e) if is_denied(&e) => Ok(None),
        Err(e) => Err(e),
    }
}

/// Loads a snapshot of the tenant. `needs` are the lists the tool cannot work without: when the
/// caller may not read one of them the tool answers "not allowed" (`Err(answer)`). The other lists
/// are loaded only when `lenient` (text.parse) and are simply left empty when forbidden.
async fn snapshot(
    ctx: &Ctx,
    needs: &[Src],
    lenient: bool,
) -> Result<std::result::Result<Snapshot, Value>> {
    let mut snap = Snapshot::default();
    for src in [Src::Parties, Src::Items, Src::Accounts] {
        if !needs.contains(&src) && !lenient {
            continue;
        }
        let Some(rows) = load(ctx, src).await? else {
            if needs.contains(&src) {
                return Ok(Err(not_allowed(match src {
                    Src::Parties => "parties",
                    Src::Items => "items",
                    Src::Accounts => "the chart of accounts",
                })));
            }
            continue;
        };
        match src {
            Src::Parties => fill_parties(&mut snap, rows),
            Src::Items => fill_items(&mut snap, rows),
            Src::Accounts => fill_accounts(&mut snap, rows),
        }
    }
    Ok(Ok(snap))
}

fn fill_parties(snap: &mut Snapshot, rows: Vec<Value>) {
    for r in rows {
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
}

fn fill_items(snap: &mut Snapshot, rows: Vec<Value>) {
    for r in rows {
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
}

fn fill_accounts(snap: &mut Snapshot, rows: Vec<Value>) {
    for r in rows {
        let name = s(&r, &["name"]);
        snap.accounts.push(Account {
            id: s(&r, &["id"]),
            kind: s(&r, &["type", "kind"]),
            folds: folds_of(&[name.as_str()]),
            name,
        });
    }
}

/// A strict (`additionalProperties: false`) input schema listing every key the tool reads.
fn strict(props: Value) -> Value {
    json!({"type": "object", "additionalProperties": false, "properties": props})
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
        let nlu = Arc::new(Nlu::new(Config::new(
            Date::from_unix_days(0).expect("epoch"),
        )));
        macro_rules! tool {
            ($name:expr, $title:expr, $desc:expr, $schema:expr, $needs:expr, $lenient:expr, $f:expr) => {{
                let nlu = nlu.clone();
                sarbast_posting::strict::capability(
                    r,
                    CapabilityDescriptor::query($name, $title, strict($schema))
                        .describe($desc)
                        .expose(&[Door::Http, Door::Mcp, Door::Ai]),
                    handler(move |ctx: Ctx, input: Value| {
                        let nlu = nlu.clone();
                        async move {
                            let snap = match snapshot(&ctx, $needs, $lenient).await? {
                                Ok(s) => s,
                                Err(answer) => return Ok(answer),
                            };
                            let f: fn(&Nlu, &Snapshot, &Value) -> Value = $f;
                            Ok(f(&nlu.on_day(today(&ctx).await?), &snap, &input))
                        }
                    }),
                );
            }};
        }
        tool!(
            "sb_assist.text.parse",
            "Parse text",
            "Turn a sentence into draft fields; nothing is posted.",
            json!({"text": {"type": "string"}, "locale_hint": {"type": "string"}, "kind_hint": {"type": "string"}}),
            &[],
            true,
            |n, s, i| n.text_parse(s, i)
        );
        tool!(
            "sb_assist.party.find",
            "Find party",
            "Fuzzy find customers and suppliers.",
            json!({"query": {"type": "string"}, "limit": {"type": ["integer", "null"]}, "kind": {"type": "string"}}),
            &[Src::Parties],
            false,
            |n, s, i| n.party_find(s, i)
        );
        tool!(
            "sb_assist.item.find",
            "Find item",
            "Fuzzy find items.",
            json!({"query": {"type": "string"}, "limit": {"type": ["integer", "null"]}}),
            &[Src::Items],
            false,
            |n, s, i| n.item_find(s, i)
        );
        tool!(
            "sb_assist.account.find",
            "Find account",
            "Fuzzy find ledger accounts.",
            json!({"query": {"type": "string"}, "limit": {"type": ["integer", "null"]}, "type": {"type": "string"}}),
            &[Src::Accounts],
            false,
            |n, s, i| n.account_find(s, i)
        );
        tool!(
            "sb_assist.balance.get",
            "Party balance",
            "Balance of a party returned by party.find.",
            json!({"party_id": {"type": "string"}}),
            &[Src::Parties],
            false,
            |n, s, i| n.balance_get(s, i)
        );
        {
            let nlu = nlu.clone();
            sarbast_posting::strict::capability(
                r,
                CapabilityDescriptor::query("sb_assist.context.get", "Context", strict(json!({})))
                    .describe("Today, currency, units and limits.")
                    .expose(&[Door::Http, Door::Mcp, Door::Ai]),
                handler(move |ctx: Ctx, _input: Value| {
                    let nlu = nlu.clone();
                    async move { Ok(nlu.on_day(today(&ctx).await?).context_get("en", "standard")) }
                }),
            );
        }
        {
            let nlu = nlu.clone();
            sarbast_posting::strict::capability(
                r,
                CapabilityDescriptor::query(
                    "sb_assist.report.run",
                    "Run report",
                    strict(json!({
                        "report": {"type": "string"},
                        "from": {"type": "string"},
                        "to": {"type": "string"},
                        "party_id": {"type": ["string", "null"]},
                        "limit": {"type": ["integer", "null"]}
                    })),
                )
                .describe("Run a named report (read only).")
                .expose(&[Door::Http, Door::Mcp, Door::Ai]),
                handler(move |ctx: Ctx, input: Value| {
                    let nlu = nlu.clone();
                    async move {
                        let (rep, key, from, to, party, _limit) =
                            match tools::report_validate(&input) {
                                Ok(x) => x,
                                Err(e) => return Ok(e),
                            };
                        if let Some(p) = &party {
                            if let Err(e) = nlu.check_id(p, "sb_assist.party.find") {
                                return Ok(e);
                            }
                        }
                        let Some(key) = key else {
                            return Ok(tools::err(
                                "not_available",
                                &format!(
                                    "report `{rep}` is not available through the assistant yet"
                                ),
                                json!({"report": ["sales_today", "sales_by_customer", "sales_by_item", "aged_receivables", "vat"]}),
                                json!({"report": "sales_today"}),
                            ));
                        };
                        let t = today(&ctx).await?.iso();
                        let inp = json!({"from": from.clone().unwrap_or(t.clone()), "to": to.unwrap_or(t)});
                        // The same capability the direct API needs, run as the caller.
                        let cap = format!("sb_trade.report.{key}");
                        let data = match ctx.kernel().execute(ctx.clone(), &cap, inp).await {
                            Ok(d) => d,
                            Err(e) if is_denied(&e) => return Ok(not_allowed("this report")),
                            Err(e) => return Err(e),
                        };
                        Ok(tools::ok(
                            json!({"report": rep, "result": data}),
                            "Read-only result.",
                        ))
                    }
                }),
            );
        }
        Ok(())
    }
}
