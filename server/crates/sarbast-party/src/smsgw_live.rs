//! The SMS panels a shop can use (Kavenegar, IPPanel, SMS.ir, Melipayamak): plain HTTP, no SDK.
//! A request is built as data, sent once, and the answer is read back. Keys never appear in errors.
use std::sync::Mutex;
use std::time::Duration;

use sarbast_posting::providers::form_encode;
use serde_json::{Value, json};

/// Provider codes a live adapter exists for.
pub const PROVIDERS: [&str; 4] = ["kavenegar", "ippanel", "smsir", "melipayamak"];

/// What a shop entered for its panel.
#[derive(Clone, Default)]
pub struct Account {
    pub provider: String,
    /// API key, or the password for Melipayamak.
    pub key: String,
    /// Melipayamak only.
    pub username: String,
    pub sender: String,
}

impl Account {
    /// Whether enough is filled in to try a send.
    pub fn complete(&self) -> bool {
        PROVIDERS.contains(&self.provider.as_str())
            && !self.key.is_empty()
            && match self.provider.as_str() {
                "melipayamak" => !self.username.is_empty() && !self.sender.is_empty(),
                "ippanel" | "smsir" => !self.sender.is_empty(),
                _ => true,
            }
    }
}

/// One message: the ready text, and for panels that only take approved patterns, the pattern code
/// with its values (`name`, `shop`, `amount`, `number`, `date`).
#[derive(Clone, Default)]
pub struct Outgoing {
    /// Local form for Iran (`09…`), `00964…` for Iraq.
    pub to: String,
    /// International form (`+98…`).
    pub international: String,
    pub body: String,
    pub pattern: String,
    pub vars: Vec<(String, String)>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Request {
    pub url: String,
    pub headers: Vec<(&'static str, String)>,
    pub body: String,
}

/// Why a message did not go.
#[derive(Debug, PartialEq, Eq)]
pub enum Failure {
    /// The panel was never reached: safe to try again later.
    Offline,
    /// No answer we can trust; it may or may not have gone.
    Unreachable,
    /// The panel said no; the text is its own (masked) answer.
    Rejected(String),
}

const FORM: &str = "application/x-www-form-urlencoded";
const JSON: &str = "application/json";

/// Kavenegar pattern slots: these are fixed so the shop can write its pattern to match.
/// `token10` and `token20` may hold spaces, the others may not.
fn kavenegar_slot(var: &str) -> &'static str {
    match var {
        "name" => "token10",
        "shop" => "token20",
        "amount" => "token",
        "number" => "token2",
        _ => "token3",
    }
}

pub fn request(a: &Account, m: &Outgoing, base: Option<&str>) -> Request {
    let at = |host: &str, path: &str| format!("{}{path}", base.unwrap_or(host));
    let form = |pairs: &[(&str, &str)]| {
        pairs
            .iter()
            .filter(|(_, v)| !v.is_empty())
            .map(|(k, v)| format!("{k}={}", form_encode(v)))
            .collect::<Vec<_>>()
            .join("&")
    };
    let content = |t: &str| ("Content-Type", t.to_string());
    let pattern = !m.pattern.is_empty();
    match a.provider.as_str() {
        "kavenegar" => {
            let path = |what: &str| format!("/v1/{}/{what}.json", form_encode(&a.key));
            let host = "https://api.kavenegar.com";
            if pattern {
                let values: Vec<(&str, String)> = m
                    .vars
                    .iter()
                    .map(|(k, v)| {
                        let slot = kavenegar_slot(k);
                        let spaces = matches!(slot, "token10" | "token20");
                        let v = if spaces {
                            v.clone()
                        } else {
                            v.split_whitespace().collect::<Vec<_>>().join("\u{200c}")
                        };
                        (slot, v)
                    })
                    .collect();
                let mut pairs = vec![("receptor", m.to.as_str()), ("template", &m.pattern)];
                pairs.extend(values.iter().map(|(k, v)| (*k, v.as_str())));
                Request {
                    url: at(host, &path("verify/lookup")),
                    headers: vec![content(FORM)],
                    body: form(&pairs),
                }
            } else {
                Request {
                    url: at(host, &path("sms/send")),
                    headers: vec![content(FORM)],
                    body: form(&[
                        ("receptor", &m.to),
                        ("sender", &a.sender),
                        ("message", &m.body),
                    ]),
                }
            }
        }
        "ippanel" => {
            let body = if pattern {
                let params: serde_json::Map<String, Value> =
                    m.vars.iter().map(|(k, v)| (k.clone(), json!(v))).collect();
                json!({ "sending_type": "pattern", "from_number": a.sender, "code": m.pattern,
                        "recipients": [m.international], "params": params })
            } else {
                json!({ "sending_type": "webservice", "from_number": a.sender, "message": m.body,
                        "params": { "recipients": [m.international] } })
            };
            Request {
                url: at("https://edge.ippanel.com", "/v1/api/send"),
                headers: vec![content(JSON), ("Authorization", a.key.clone())],
                body: body.to_string(),
            }
        }
        "smsir" => {
            let (path, body) = if pattern {
                let parameters: Vec<Value> = m
                    .vars
                    .iter()
                    .map(|(k, v)| json!({ "name": k.to_ascii_uppercase(), "value": v }))
                    .collect();
                (
                    "/v1/send/verify",
                    json!({ "mobile": m.to, "templateId": m.pattern.parse::<i64>().unwrap_or(0),
                            "parameters": parameters }),
                )
            } else {
                (
                    "/v1/send/bulk",
                    json!({ "lineNumber": a.sender.parse::<i64>().unwrap_or(0),
                            "messageText": m.body, "mobiles": [m.to], "sendDateTime": Value::Null }),
                )
            };
            Request {
                url: at("https://api.sms.ir", path),
                headers: vec![content(JSON), ("X-API-KEY", a.key.clone())],
                body: body.to_string(),
            }
        }
        _ => {
            let host = "https://rest.payamak-panel.com";
            let mut pairs = vec![("username", a.username.as_str()), ("password", &a.key)];
            let joined = m
                .vars
                .iter()
                .map(|(_, v)| v.as_str())
                .collect::<Vec<_>>()
                .join(";");
            let path = if pattern {
                pairs.extend([
                    ("to", m.to.as_str()),
                    ("text", &joined),
                    ("bodyId", &m.pattern),
                ]);
                "/api/SendSMS/BaseServiceNumber"
            } else {
                pairs.extend([
                    ("to", m.to.as_str()),
                    ("from", &a.sender),
                    ("text", &m.body),
                    ("isFlash", "false"),
                ]);
                "/api/SendSMS/SendSMS"
            };
            Request {
                url: at(host, path),
                headers: vec![content(FORM)],
                body: form(&pairs),
            }
        }
    }
}

/// The receipt in the panel's answer, or `None` when it refused.
pub fn receipt(provider: &str, status: u16, body: &str) -> Option<String> {
    if status / 100 != 2 {
        return None;
    }
    let answer: Value = serde_json::from_str(body).ok()?;
    let s = |v: &Value| match v {
        Value::String(s) if !s.is_empty() => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    };
    match provider {
        "kavenegar" => {
            let e = &answer["entries"];
            (answer["return"]["status"].as_i64() == Some(200))
                .then(|| {
                    s(if e.is_array() {
                        &e[0]["messageid"]
                    } else {
                        &e["messageid"]
                    })
                })
                .flatten()
        }
        "ippanel" => (answer["meta"]["status"].as_bool() == Some(true))
            .then(|| s(&answer["data"]["message_outbox_ids"][0]))
            .flatten(),
        "smsir" => (answer["status"].as_i64() == Some(1))
            .then(|| s(&answer["data"]["packId"]).or_else(|| s(&answer["data"]["messageId"])))
            .flatten(),
        _ => (answer["RetStatus"].as_i64() == Some(1))
            .then(|| s(&answer["Value"]))
            .flatten(),
    }
}

/// The panel's answer as it is kept in the log: the key hidden, at most 300 characters.
pub fn masked(a: &Account, text: &str) -> String {
    let text = if a.key.is_empty() {
        text.to_string()
    } else {
        text.replace(&a.key, "•••")
    };
    text.chars().take(300).collect()
}

static TEST_BASE: Mutex<Option<String>> = Mutex::new(None);

/// Tests only: point every panel at a local fake server.
pub fn set_test_base(url: Option<String>) {
    if let Ok(mut g) = TEST_BASE.lock() {
        *g = url;
    }
}

fn client() -> Result<reqwest::Client, Failure> {
    // reqwest comes without a TLS backend; an error means one is already installed
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| Failure::Offline)
}

/// Sends one message; returns the panel's receipt.
pub async fn send(a: &Account, m: &Outgoing) -> Result<String, Failure> {
    let base = TEST_BASE.lock().ok().and_then(|g| g.clone());
    let r = request(a, m, base.as_deref());
    let mut call = client()?.post(&r.url).body(r.body);
    for (k, v) in &r.headers {
        call = call.header(*k, v);
    }
    let answer = call.send().await.map_err(|e| {
        if e.is_connect() {
            Failure::Offline
        } else {
            Failure::Unreachable
        }
    })?;
    let status = answer.status().as_u16();
    let body = answer.text().await.map_err(|_| Failure::Unreachable)?;
    receipt(&a.provider, status, &body).ok_or_else(|| Failure::Rejected(masked(a, &body)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account(provider: &str) -> Account {
        Account {
            provider: provider.into(),
            key: "k-secret".into(),
            username: "u".into(),
            sender: "1000".into(),
        }
    }

    fn outgoing(pattern: &str) -> Outgoing {
        Outgoing {
            to: "09350000001".into(),
            international: "+989350000001".into(),
            body: "hi there".into(),
            pattern: pattern.into(),
            vars: vec![
                ("name".into(), "A B".into()),
                ("amount".into(), "5 000".into()),
            ],
        }
    }

    #[test]
    fn plain_text_and_pattern_requests() {
        let plain = request(&account("kavenegar"), &outgoing(""), None);
        assert!(plain.url.ends_with("/v1/k-secret/sms/send.json"));
        assert!(plain.body.contains("message=hi%20there"));
        let lookup = request(&account("kavenegar"), &outgoing("debt"), None);
        assert!(lookup.url.ends_with("/verify/lookup.json"));
        assert!(
            lookup
                .body
                .contains("template=debt&token10=A%20B&token=5%E2%80%8C000")
        );
        let ip = request(&account("ippanel"), &outgoing("abc"), Some("http://x"));
        assert_eq!(ip.url, "http://x/v1/api/send");
        assert!(ip.body.contains("\"sending_type\":\"pattern\""));
        assert!(ip.body.contains("+989350000001"));
    }

    #[test]
    fn answers_are_read_and_keys_hidden() {
        let ok = r#"{"data":{"message_outbox_ids":[7]},"meta":{"status":true}}"#;
        assert_eq!(receipt("ippanel", 200, ok), Some("7".into()));
        assert_eq!(
            receipt("ippanel", 200, r#"{"meta":{"status":false}}"#),
            None
        );
        assert_eq!(receipt("kavenegar", 500, ok), None);
        assert_eq!(masked(&account("smsir"), "bad key k-secret"), "bad key •••");
    }
}
