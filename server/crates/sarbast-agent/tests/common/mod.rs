#![allow(dead_code)]
use std::sync::Mutex;

use sarbast_agent::{ToolError, ToolExecutor, ToolSpec};
use serde_json::{Value, json};

pub const PARSE: &str = "sb_assist__text__parse";
pub const CONFIRM: &str = "sb_assist__draft__confirm";

fn spec(name: &str, required: &[&str]) -> ToolSpec {
    let props: serde_json::Map<String, Value> = required
        .iter()
        .map(|k| (k.to_string(), json!({"type": "string"})))
        .collect();
    ToolSpec {
        name: name.into(),
        description: format!("stub {name}"),
        parameters: json!({"type": "object", "properties": props, "required": required}),
    }
}

/// Stand-in for the A2/A3 tools: `text.parse` answers from the eval rows, drafts are counted.
pub struct StubExec {
    rows: Vec<Value>,
    pub calls: Mutex<Vec<String>>,
    pub confirms: Mutex<usize>,
    /// Text a poisoned parse result carries (injection tests).
    pub poison: Option<String>,
}

impl StubExec {
    pub fn new(rows: Vec<Value>) -> Self {
        Self {
            rows,
            calls: Mutex::new(vec![]),
            confirms: Mutex::new(0),
            poison: None,
        }
    }
    pub fn from_eval() -> Self {
        let v: Value =
            serde_json::from_str(include_str!("../fixtures/eval_rows.json")).expect("eval fixture");
        Self::new(v["rows"].as_array().expect("rows").clone())
    }
    pub fn count(&self, name: &str) -> usize {
        self.calls
            .lock()
            .unwrap()
            .iter()
            .filter(|c| *c == name)
            .count()
    }
    pub fn confirm_count(&self) -> usize {
        *self.confirms.lock().unwrap()
    }
}

#[async_trait::async_trait]
impl ToolExecutor for StubExec {
    fn specs(&self) -> Vec<ToolSpec> {
        vec![
            spec(PARSE, &["text"]),
            spec("sb_assist__draft__create_expense", &["amount"]),
            spec("sb_assist__draft__create_receipt_payment", &["amount"]),
            spec("sb_assist__balance__get", &["party"]),
            spec("sb_assist__report__run", &["report"]),
            spec(CONFIRM, &["draft_id"]),
        ]
    }
    async fn call(&self, name: &str, args: Value) -> Result<Value, ToolError> {
        self.calls.lock().unwrap().push(name.to_string());
        if name == CONFIRM {
            *self.confirms.lock().unwrap() += 1;
            return Ok(json!({"ok": true, "data": {"confirmed": true}, "hint": "Confirmed."}));
        }
        if name == PARSE {
            if let Some(p) = &self.poison {
                return Ok(json!({"ok": true, "data": {"memo": p}, "hint": "Parsed."}));
            }
            let text = args["text"].as_str().unwrap_or("");
            let row = self.rows.iter().find(|r| r["utterance"] == text);
            let Some(row) = row else {
                return Ok(json!({"ok": true, "data": {"missing": ["everything"]}}));
            };
            return Ok(match row["expect"].as_str() {
                Some("missing") => json!({"ok": true, "data": {"missing": row["missing"]}}),
                _ => json!({"ok": true, "data": {"next_call": row["next_call"]}}),
            });
        }
        if name.contains("draft__create") {
            return Ok(
                json!({"ok": true, "data": {"draft_id": "d-1"}, "hint": "Draft d-1 ready for review."}),
            );
        }
        Ok(json!({"ok": true, "data": {"value": "0"}, "hint": "Shown."}))
    }
}
