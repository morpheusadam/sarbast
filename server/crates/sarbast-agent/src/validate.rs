//! A small JSON-Schema subset check for model-made arguments, so a weak model gets an error that
//! says what to fix (spec 5, point 4): `code`, `message`, `expected`, `example`.
use serde_json::{Map, Value, json};

/// What the model sees when a call fails.
#[derive(Debug, Clone, PartialEq)]
pub struct ToolError {
    pub code: String,
    pub message: String,
    pub expected: Option<String>,
    pub example: Option<Value>,
}

impl ToolError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            expected: None,
            example: None,
        }
    }
    pub fn expected(mut self, e: impl Into<String>) -> Self {
        self.expected = Some(e.into());
        self
    }
    pub fn example(mut self, e: Value) -> Self {
        self.example = Some(e);
        self
    }
    /// The JSON the model reads.
    pub fn to_json(&self) -> Value {
        let mut m = Map::new();
        m.insert("ok".into(), json!(false));
        m.insert("code".into(), json!(self.code));
        m.insert("message".into(), json!(self.message));
        if let Some(e) = &self.expected {
            m.insert("expected".into(), json!(e));
        }
        if let Some(e) = &self.example {
            m.insert("example".into(), e.clone());
        }
        Value::Object(m)
    }
}

fn type_ok(t: &str, v: &Value) -> bool {
    match t {
        "string" => v.is_string(),
        "integer" => v.is_i64() || v.is_u64(),
        "number" => v.is_number(),
        "boolean" => v.is_boolean(),
        "array" => v.is_array(),
        "object" => v.is_object(),
        "null" => v.is_null(),
        _ => true,
    }
}

/// A ready-made example call: the schema's own `examples[0]`, else one built from the required
/// properties.
pub fn example_for(schema: &Value) -> Value {
    if let Some(e) = schema.pointer("/examples/0") {
        return e.clone();
    }
    let mut out = Map::new();
    let props = schema.get("properties").and_then(Value::as_object);
    if let (Some(req), Some(props)) = (schema.get("required").and_then(Value::as_array), props) {
        for r in req.iter().filter_map(Value::as_str) {
            let p = props.get(r).cloned().unwrap_or(Value::Null);
            let v = if let Some(e) = p.pointer("/enum/0") {
                e.clone()
            } else {
                match p.get("type").and_then(Value::as_str) {
                    Some("integer") | Some("number") => json!(1),
                    Some("boolean") => json!(false),
                    Some("array") => json!([]),
                    Some("object") => json!({}),
                    _ => json!("..."),
                }
            };
            out.insert(r.to_string(), v);
        }
    }
    Value::Object(out)
}

/// Check `args` against `schema` (type, required, properties, additionalProperties:false, enum,
/// min/max length, minimum/maximum). The first problem wins.
pub fn validate(tool: &str, schema: &Value, args: &Value) -> Result<(), ToolError> {
    let fail = |msg: String, expected: String| {
        ToolError::new("bad_arguments", msg)
            .expected(expected)
            .example(json!({"tool": tool, "args": example_for(schema)}))
    };
    let Some(obj) = args.as_object() else {
        return Err(fail(
            format!(
                "arguments of {tool} must be a JSON object; got {}",
                short(args)
            ),
            "a JSON object matching the tool schema".into(),
        ));
    };
    let props = schema.get("properties").and_then(Value::as_object);
    if let Some(req) = schema.get("required").and_then(Value::as_array) {
        for r in req.iter().filter_map(Value::as_str) {
            if !obj.contains_key(r) {
                return Err(fail(
                    format!("missing required argument `{r}`"),
                    format!("required: {}", list_required(req)),
                ));
            }
        }
    }
    for (k, v) in obj {
        let Some(p) = props.and_then(|p| p.get(k)) else {
            if schema.get("additionalProperties") == Some(&json!(false)) {
                let allowed: Vec<&str> = props
                    .map(|p| p.keys().map(String::as_str).collect())
                    .unwrap_or_default();
                return Err(fail(
                    format!("unknown argument `{k}`"),
                    format!("only these arguments: {}", allowed.join(", ")),
                ));
            }
            continue;
        };
        if let Some(t) = p.get("type").and_then(Value::as_str)
            && !type_ok(t, v)
        {
            return Err(fail(
                format!("`{k}` must be of type {t}; got {}", short(v)),
                format!("`{k}` is a {t}"),
            ));
        }
        if let Some(en) = p.get("enum").and_then(Value::as_array)
            && !en.contains(v)
        {
            let all: Vec<String> = en.iter().map(|e| e.to_string()).collect();
            return Err(fail(
                format!("`{k}` has an invalid value {}", short(v)),
                format!("one of: {}", all.join(", ")),
            ));
        }
        if let Some(s) = v.as_str() {
            let len = s.chars().count() as u64;
            if let Some(min) = p.get("minLength").and_then(Value::as_u64)
                && len < min
            {
                return Err(fail(
                    format!("`{k}` is too short"),
                    format!("at least {min} characters"),
                ));
            }
            if let Some(max) = p.get("maxLength").and_then(Value::as_u64)
                && len > max
            {
                return Err(fail(
                    format!("`{k}` is too long ({len} characters)"),
                    format!("at most {max} characters"),
                ));
            }
        }
        if let Some(n) = v.as_f64() {
            if let Some(min) = p.get("minimum").and_then(Value::as_f64)
                && n < min
            {
                return Err(fail(
                    format!("`{k}` is below {min}"),
                    format!("minimum {min}"),
                ));
            }
            if let Some(max) = p.get("maximum").and_then(Value::as_f64)
                && n > max
            {
                return Err(fail(
                    format!("`{k}` is above {max}"),
                    format!("maximum {max}"),
                ));
            }
        }
    }
    Ok(())
}

fn list_required(req: &[Value]) -> String {
    req.iter()
        .filter_map(Value::as_str)
        .collect::<Vec<_>>()
        .join(", ")
}

fn short(v: &Value) -> String {
    let s = v.to_string();
    if s.chars().count() > 60 {
        format!("{}...", s.chars().take(60).collect::<String>())
    } else {
        s
    }
}
