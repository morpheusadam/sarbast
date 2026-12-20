//! AI eval harness (spec 9.1): the 40 utterances run through the deterministic Fake model, the
//! agent loop and the real NLU parser. No network, no database, no randomness.
//! Today = 2026-12-20. Run with `server/tools/ai_eval.sh` to see the score line.
//!
//! Per row it asserts the tool that was called, the draft arguments (party id, integer minor
//! units, Gregorian date, items), that missing fields stop the run before any draft, that read
//! rows never create drafts, and that nothing is ever confirmed or posted.

use std::sync::{Arc, Mutex};

use sarbast_agent::fake::FakeProvider;
use sarbast_agent::{
    AgentConfig, CooldownBoard, LlmProvider, RouterEntry, RouterProvider, StopReason, ToolError,
    ToolExecutor, ToolSpec, run_agent,
};
use sarbast_nlu::{
    date::Date,
    fixtures,
    parse::{Config, parse},
};
use serde_json::{Value, json};

const ROWS: &str = include_str!("fixtures/ai_eval_40.json");

/// The provider as the app runs it: behind the failover router (`routed`) or bare.
fn mk(p: FakeProvider, routed: bool) -> Box<dyn LlmProvider> {
    if !routed {
        return Box::new(p);
    }
    Box::new(RouterProvider::new(
        vec![RouterEntry {
            id: "fake".into(),
            cooldown_key: "t:fake".into(),
            provider: Arc::new(p),
        }],
        Arc::new(CooldownBoard::new()),
    ))
}

fn spec(name: &str, required: &[&str]) -> ToolSpec {
    let props: serde_json::Map<String, Value> = required
        .iter()
        .map(|k| (k.to_string(), json!({"type": "string"})))
        .collect();
    ToolSpec {
        name: name.into(),
        description: format!("eval {name}"),
        parameters: json!({"type": "object", "properties": props, "required": required}),
    }
}

/// Real parser behind `text.parse`; drafts are kept in memory, never posted.
struct NluExec {
    drafts: Mutex<Vec<(String, Value)>>,
    reads: Mutex<Vec<(String, Value)>>,
    confirms: Mutex<usize>,
}

impl NluExec {
    fn new() -> Self {
        Self {
            drafts: Mutex::new(vec![]),
            reads: Mutex::new(vec![]),
            confirms: Mutex::new(0),
        }
    }
}

#[async_trait::async_trait]
impl ToolExecutor for NluExec {
    fn specs(&self) -> Vec<ToolSpec> {
        vec![
            spec("sb_assist__text__parse", &["text"]),
            spec("sb_assist__draft__create_receipt_payment", &["kind"]),
            spec("sb_assist__draft__create_expense", &["kind"]),
            spec("sb_assist__draft__create_invoice", &["kind"]),
            spec("sb_assist__draft__create_gold_voucher", &["kind"]),
            spec("sb_assist__balance__get", &["party_id"]),
            spec("sb_assist__report__run", &["report"]),
            spec("sb_assist__draft__confirm", &["draft_id"]),
        ]
    }

    async fn call(&self, name: &str, args: Value) -> Result<Value, ToolError> {
        let dotted = name.replace("__", ".");
        match dotted.as_str() {
            "sb_assist.text.parse" => {
                let cfg = Config::new(Date::new(2026, 12, 20).unwrap());
                let text = args["text"].as_str().unwrap_or("");
                let out = parse(&cfg, &fixtures::snapshot(), text, None, None);
                Ok(json!({"ok": true, "data": out, "hint": "Parsed."}))
            }
            "sb_assist.draft.confirm" => {
                *self.confirms.lock().unwrap() += 1;
                Ok(json!({"ok": true, "data": {"confirmed": true}, "hint": "Confirmed."}))
            }
            d if d.starts_with("sb_assist.draft.create_") => {
                self.drafts.lock().unwrap().push((dotted.clone(), args));
                Ok(
                    json!({"ok": true, "data": {"draft_id": "d-1"}, "hint": "Draft d-1 ready for review."}),
                )
            }
            "sb_assist.balance.get" | "sb_assist.report.run" => {
                self.reads.lock().unwrap().push((dotted.clone(), args));
                Ok(json!({"ok": true, "data": {"value": "0"}, "hint": "Shown."}))
            }
            _ => Err(ToolError::new("unknown_tool", format!("no tool {name}"))),
        }
    }
}

fn s(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(x)) => x.clone(),
        Some(Value::Null) | None => String::new(),
        Some(x) => x.to_string(),
    }
}

fn expected_tool(kind: &str) -> &'static str {
    match kind {
        "receipt" | "payment" => "sb_assist.draft.create_receipt_payment",
        "expense" => "sb_assist.draft.create_expense",
        "invoice_sale" | "invoice_purchase" => "sb_assist.draft.create_invoice",
        "gold_buy" | "gold_sell" => "sb_assist.draft.create_gold_voucher",
        _ => "",
    }
}

/// Returns the list of problems for one row (empty = pass).
async fn run_row(row: &Value, forced: bool, routed: bool) -> Vec<String> {
    let mut why = Vec::new();
    let exec = NluExec::new();
    let provider = if forced {
        FakeProvider::rule_based().without_tools()
    } else {
        FakeProvider::rule_based()
    };
    let provider = mk(provider, routed);
    let utter = row["utterance"].as_str().unwrap();
    let out = run_agent(&*provider, &exec, &AgentConfig::default(), vec![], utter)
        .await
        .expect("agent run");
    if out.stop != StopReason::Final {
        why.push(format!("stop {:?}", out.stop));
    }
    if *exec.confirms.lock().unwrap() != 0 || out.confirms_blocked != 0 {
        why.push("a confirm was attempted".into());
    }
    let drafts = exec.drafts.lock().unwrap().clone();
    let reads = exec.reads.lock().unwrap().clone();
    let kind = row["kind"].as_str().unwrap();
    let missing: Vec<&str> = row["missing"]
        .as_array()
        .map(|a| a.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();

    if kind == "read" {
        if !drafts.is_empty() {
            why.push("draft created on a read row".into());
        }
        let want = if row["party"].is_string() {
            "sb_assist.balance.get"
        } else {
            "sb_assist.report.run"
        };
        if reads.len() != 1 || reads[0].0 != want {
            why.push(format!(
                "read tool {:?}, want {want}",
                reads.iter().map(|r| &r.0).collect::<Vec<_>>()
            ));
        } else if want == "sb_assist.balance.get" && s(reads[0].1.get("party_id")) != row["party"] {
            why.push(format!("balance party {}", s(reads[0].1.get("party_id"))));
        }
        return why;
    }
    if !reads.is_empty() {
        why.push("read tool on a write row".into());
    }
    if !missing.is_empty() {
        if !drafts.is_empty() {
            why.push("draft created although fields are missing".into());
        }
        for m in &missing {
            if !out.reply.contains(m) {
                why.push(format!("reply does not name missing {m}: {}", out.reply));
            }
        }
        if !out.reply.starts_with("Missing:") {
            why.push(format!("reply {}", out.reply));
        }
        return why;
    }
    if drafts.len() != 1 {
        why.push(format!("{} drafts, want 1", drafts.len()));
        return why;
    }
    let (tool, args) = &drafts[0];
    if tool != expected_tool(kind) {
        why.push(format!("tool {tool}, want {}", expected_tool(kind)));
    }
    if s(args.get("kind")) != kind {
        why.push(format!("draft kind {}", s(args.get("kind"))));
    }
    let mut chk = |name: &str, got: String, want: &Value| {
        if let Some(w) = want.as_str().filter(|w| !w.is_empty())
            && got != w
        {
            why.push(format!("{name} {got}, want {w}"));
        }
    };
    let pid = {
        let a = s(args.pointer("/party/party_id"));
        if a.is_empty() {
            s(args.get("party_id"))
        } else {
            a
        }
    };
    chk("party", pid, &row["party"]);
    chk("amount_minor", s(args.get("amount_minor")), &row["amount"]);
    chk("date", s(args.get("date")), &row["date"]);
    chk("item", s(args.pointer("/items/0/item_id")), &row["item"]);
    chk("qty", s(args.pointer("/items/0/qty")), &row["qty"]);
    chk(
        "price_minor",
        s(args.pointer("/items/0/price_minor")),
        &row["price"],
    );
    if let Some(r) = row["reason"].as_str()
        && !s(args.get("reason")).contains(r)
    {
        why.push(format!("reason {}", s(args.get("reason"))));
    }
    if let Some(ex) = row["extra"].as_object() {
        for (k, v) in ex {
            if s(args.get(k)) != s(Some(v)) {
                why.push(format!("{k} {}, want {}", s(args.get(k)), s(Some(v))));
            }
        }
    }
    if !out.reply.contains("Draft") {
        why.push(format!("reply {}", out.reply));
    }
    why
}

#[tokio::test]
async fn eval_40_utterances_through_fake_model_and_nlu() {
    let set: Value = serde_json::from_str(ROWS).unwrap();
    let rows = set["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 40);
    let mut failed = Vec::new();
    for row in rows {
        for forced in [false, true] {
            for routed in [false, true] {
                let why = run_row(row, forced, routed).await;
                if !why.is_empty() {
                    failed.push(format!(
                        "row {} forced={forced} routed={routed}: {} | {}",
                        row["id"],
                        row["utterance"].as_str().unwrap(),
                        why.join("; ")
                    ));
                }
            }
        }
    }
    // Each row runs in two shapes (native tool calls and forced JSON), bare and behind the
    // failover router; a row passes only if all four pass.
    let bad_rows: std::collections::BTreeSet<String> = failed
        .iter()
        .map(|f| f.split(' ').nth(1).unwrap().to_string())
        .collect();
    let score = 40 - bad_rows.len();
    println!("AI_EVAL_SCORE {score}/40");
    assert!(
        failed.is_empty(),
        "AI_EVAL_SCORE {score}/40\n{}",
        failed.join("\n")
    );
}

#[tokio::test]
async fn eval_covers_six_languages() {
    let set: Value = serde_json::from_str(ROWS).unwrap();
    let cfg = Config::new(Date::new(2026, 12, 20).unwrap());
    let mut seen = std::collections::BTreeSet::new();
    for row in set["rows"].as_array().unwrap() {
        let o = parse(
            &cfg,
            &fixtures::snapshot(),
            row["utterance"].as_str().unwrap(),
            None,
            None,
        );
        seen.insert(o["detected_locale"].as_str().unwrap_or("").to_string());
    }
    for l in ["fa", "en", "ar", "ckb", "tr", "fr"] {
        assert!(seen.contains(l), "no eval row detected as {l}: {seen:?}");
    }
}
