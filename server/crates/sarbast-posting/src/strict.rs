//! Strict inputs (Eqtesad FAM-7, SB-67): a command whose input schema says
//! `"additionalProperties": false` refuses a key the schema does not list, so a client typo or a
//! field the server never reads cannot be silently dropped from a posted document.
//!
//! Opt-in per object: only schemas that declare `additionalProperties: false` are enforced, and the
//! check recurses into `properties` and array `items`. The Sotun kernel is untouched; the check runs
//! in a wrapper around the handler (see [`capability`]).

use serde_json::Value;
use sotun_kernel::{CapabilityDescriptor, Ctx, HandlerFn, Registrar};
use sotun_types::{Door, Error, FieldError, Result};

use crate::Code;

/// Refuse the first key of `input` that a strict (`additionalProperties: false`) schema object
/// does not list. A `validation` error, so the API answers 4xx with the field path.
pub fn check(schema: &Value, input: &Value) -> Result<()> {
    walk(schema, input, "")
}

fn walk(schema: &Value, input: &Value, path: &str) -> Result<()> {
    match input {
        Value::Object(map) => {
            let props = schema.get("properties").and_then(Value::as_object);
            let strict = schema.get("additionalProperties") == Some(&Value::Bool(false));
            for (k, v) in map {
                let here = if path.is_empty() {
                    k.clone()
                } else {
                    format!("{path}.{k}")
                };
                match props.and_then(|p| p.get(k)) {
                    Some(sub) => walk(sub, v, &here)?,
                    None if strict => return Err(unknown(&here)),
                    None => {}
                }
            }
            Ok(())
        }
        Value::Array(items) => {
            if let Some(item_schema) = schema.get("items") {
                for (i, v) in items.iter().enumerate() {
                    let here = format!("{path}.{i}");
                    walk(item_schema, v, &here)?;
                }
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

fn unknown(path: &str) -> Error {
    let msg = "this field is not part of the command";
    Code::Validation
        .error()
        .detail(format!("{path}: {msg}"))
        .with_errors(vec![FieldError::new(path, "unknown_field", msg)])
}

/// Wrap `h` so the input is checked against `schema` first.
pub fn wrap(schema: Value, h: HandlerFn) -> HandlerFn {
    std::sync::Arc::new(move |ctx: Ctx, input: Value| {
        let verdict = check(&schema, &input);
        let h = h.clone();
        Box::pin(async move {
            verdict?;
            h(ctx, input).await
        })
    })
}

/// A `*.void` command asked from outside (HTTP, MCP, an assistant) must say why: the reason goes
/// into the memo of the reversing entry. Calls between crates are not checked.
fn with_reason(desc: &CapabilityDescriptor, h: HandlerFn) -> HandlerFn {
    if !desc.id.ends_with(".void") {
        return h;
    }
    std::sync::Arc::new(move |ctx: Ctx, input: Value| {
        if ctx.door != Door::Internal && reason(&input).is_none() {
            let msg = "say why this document is voided";
            let e = Code::Validation
                .error()
                .detail(msg)
                .with_errors(vec![FieldError::new("reason", "required", msg)]);
            return Box::pin(async move { Err(e) });
        }
        h(ctx, input)
    })
}

/// The trimmed `reason` of a void command, if one was given.
pub fn reason(input: &Value) -> Option<&str> {
    let s = input.get("reason")?.as_str()?.trim();
    (!s.is_empty()).then_some(s)
}

/// The memo of a reversing entry: what was voided, then why.
pub fn void_memo(what: &str, number: Option<&str>, input: &Value) -> String {
    let mut memo = format!("Void {what} {}", number.unwrap_or(""));
    memo.truncate(memo.trim_end().len());
    if let Some(why) = reason(input) {
        memo = format!("{memo}: {why}");
    }
    // the memo column holds 500 characters
    memo.chars().take(500).collect()
}

/// `r.capability(desc, h)` with the strict check around `h`; use it for commands whose schema is
/// complete and declares `additionalProperties: false`.
pub fn capability(r: &mut Registrar<'_>, desc: CapabilityDescriptor, h: HandlerFn) {
    let schema = desc.input_schema.clone();
    let h = with_reason(&desc, h);
    r.capability(desc, wrap(schema, h));
}

/// [`capability`] for a command that saves several records: it runs as one unit of work, so an
/// error or a lost connection half-way leaves nothing behind. Not for commands that call a network
/// service: the transaction would stay open for the whole call.
pub fn atomic(r: &mut Registrar<'_>, desc: CapabilityDescriptor, h: HandlerFn) {
    let schema = desc.input_schema.clone();
    let h = with_reason(&desc, h);
    let in_unit: HandlerFn = std::sync::Arc::new(move |ctx: Ctx, input: Value| {
        let h = h.clone();
        Box::pin(async move { sotun_engine::unit(&ctx, h(ctx.clone(), input)).await })
    });
    r.capability(desc, wrap(schema, in_unit));
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::check;

    fn schema() -> serde_json::Value {
        json!({
            "type": "object",
            "additionalProperties": false,
            "properties": {
                "party_id": { "type": "string" },
                "lines": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": { "kind": { "type": "string" } }
                    }
                },
                "header": { "type": "object" }
            }
        })
    }

    #[test]
    fn known_keys_pass() {
        let v =
            json!({ "party_id": "x", "lines": [{ "kind": "gold_in" }], "header": { "any": 1 } });
        assert!(check(&schema(), &v).is_ok());
    }

    #[test]
    fn unknown_top_key_is_refused_with_its_path() {
        let e = check(&schema(), &json!({ "bogus": 1 })).unwrap_err();
        assert_eq!(e.errors[0].path, "bogus");
    }

    #[test]
    fn unknown_line_key_is_refused_with_its_path() {
        let v = json!({ "lines": [{ "kind": "a" }, { "kind": "b", "bogus_field": 1 }] });
        let e = check(&schema(), &v).unwrap_err();
        assert_eq!(e.errors[0].path, "lines.1.bogus_field");
    }

    #[test]
    fn a_schema_without_the_flag_is_not_enforced() {
        let open = json!({ "type": "object", "properties": { "a": { "type": "string" } } });
        assert!(check(&open, &json!({ "b": 1 })).is_ok());
    }
}
