//! Live Moadian (tax e-invoice) gateway skeleton behind `MoadianGateway`.
//! OFF by default (`SARBAST_LIVE_MOADIAN=1` plus keys), never calls the network on its own, and
//! `submit` stops before sending because JWS signing and JWE encryption are not built yet.
//! Shapes and sources: `docs/providers/moadian.md` (unverified fields are marked there).
use sarbast_posting::providers::{HttpRequest, HttpTransport, LiveConfig, NoNetwork, form_encode};
use serde_json::Value;

use crate::moadian::{MoadianGateway, Outcome, Reply};

pub const KEYS: [&str; 4] = [
    "SARBAST_MOADIAN_FISCAL_ID",
    "SARBAST_MOADIAN_PRIVATE_KEY",
    "SARBAST_MOADIAN_TOKEN",
    "SARBAST_MOADIAN_BASE_URL",
];

pub struct LiveMoadian {
    cfg: std::result::Result<LiveConfig, String>,
    http: Box<dyn HttpTransport>,
}

fn refusal(code: &str, msg: &str) -> Reply {
    Reply {
        outcome: Outcome::Transport,
        reference: String::new(),
        errors: vec![(code.to_string(), msg.to_string())],
    }
}

impl LiveMoadian {
    pub fn from_env() -> Self {
        Self::build(&|k| std::env::var(k).ok(), Box::new(NoNetwork))
    }

    pub fn build(lookup: &dyn Fn(&str) -> Option<String>, http: Box<dyn HttpTransport>) -> Self {
        Self {
            cfg: LiveConfig::from_lookup("moadian", &KEYS, lookup),
            http,
        }
    }

    /// `Ok(())` when the flag and every key are present.
    pub fn check(&self) -> std::result::Result<(), String> {
        self.cfg.as_ref().map(|_| ()).map_err(Clone::clone)
    }

    /// The inquiry request for one reference number (UNVERIFIED path and header names).
    pub fn inquiry_request(c: &LiveConfig, reference: &str) -> HttpRequest {
        HttpRequest {
            method: "GET",
            url: format!(
                "{}/inquiry-by-reference-id?referenceIds={}",
                c.get("SARBAST_MOADIAN_BASE_URL").trim_end_matches('/'),
                form_encode(reference)
            ),
            headers: vec![(
                "Authorization".into(),
                format!("Bearer {}", c.get("SARBAST_MOADIAN_TOKEN")),
            )],
            body: String::new(),
        }
    }

    /// Reads an inquiry answer (UNVERIFIED shape): a list (or one object) with `status`
    /// SUCCESS / FAILED / IN_PROGRESS and an optional `data.error` list.
    pub fn parse_inquiry(reference: &str, body: &str) -> Reply {
        let v: Value = serde_json::from_str(body).unwrap_or(Value::Null);
        let item = if v.is_array() { &v[0] } else { &v };
        let outcome = match item["status"].as_str() {
            Some("SUCCESS") => Outcome::Accepted,
            Some("FAILED") => Outcome::Rejected,
            Some("IN_PROGRESS") | Some("PENDING") => Outcome::Pending,
            _ => Outcome::Transport,
        };
        let errors = item["data"]["error"]
            .as_array()
            .map(|a| {
                a.iter()
                    .map(|e| {
                        (
                            e["code"].as_str().unwrap_or("").to_string(),
                            e["message"].as_str().unwrap_or("").to_string(),
                        )
                    })
                    .collect()
            })
            .unwrap_or_default();
        Reply {
            outcome,
            reference: reference.to_string(),
            errors,
        }
    }
}

impl MoadianGateway for LiveMoadian {
    fn submit(&self, _payload: &Value) -> Reply {
        if let Err(m) = self.check() {
            return refusal("provider.not_configured", &m);
        }
        refusal(
            "moadian.signing_not_implemented",
            "JWS signing and JWE encryption of the invoice packet are not built yet",
        )
    }

    fn inquire(&self, reference: &str) -> Reply {
        let c = match &self.cfg {
            Ok(c) => c,
            Err(m) => return refusal("provider.not_configured", m),
        };
        match self.http.execute(&Self::inquiry_request(c, reference)) {
            Ok(r) if r.status / 100 == 2 => Self::parse_inquiry(reference, &r.body),
            Ok(r) => refusal(
                "moadian.http",
                &format!("portal answered status {}", r.status),
            ),
            Err(m) => refusal("moadian.transport", &m),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sarbast_posting::providers::{HttpResponse, MockHttp};
    use serde_json::json;
    use std::sync::Arc;

    struct Shared(Arc<MockHttp>);
    impl HttpTransport for Shared {
        fn execute(&self, r: &HttpRequest) -> std::result::Result<HttpResponse, String> {
            self.0.execute(r)
        }
    }

    fn on(k: &str) -> Option<String> {
        k.starts_with("SARBAST_").then(|| {
            if k == "SARBAST_MOADIAN_BASE_URL" {
                "https://portal.invalid/api".into()
            } else {
                "1".into()
            }
        })
    }

    #[test]
    fn off_and_unkeyed_refuse() {
        let g = LiveMoadian::from_env();
        let r = g.submit(&json!({}));
        assert_eq!(r.outcome, Outcome::Transport);
        assert_eq!(r.errors[0].0, "provider.not_configured");
        assert!(g.inquire("R1").errors[0].1.contains("provider.disabled"));
    }

    #[test]
    fn keyed_submit_stops_before_network() {
        let mock = Arc::new(MockHttp::with(vec![]));
        let g = LiveMoadian::build(&on, Box::new(Shared(mock.clone())));
        assert_eq!(
            g.submit(&json!({})).errors[0].0,
            "moadian.signing_not_implemented"
        );
        assert!(mock.requests().is_empty());
    }

    #[test]
    fn inquire_reads_mock_answers() {
        let mock = Arc::new(MockHttp::with(vec![
            MockHttp::ok(r#"[{"status":"SUCCESS"}]"#),
            MockHttp::ok(
                r#"{"status":"FAILED","data":{"error":[{"code":"2001","message":"bad"}]}}"#,
            ),
        ]));
        let g = LiveMoadian::build(&on, Box::new(Shared(mock.clone())));
        assert_eq!(g.inquire("R1").outcome, Outcome::Accepted);
        let r = g.inquire("R2");
        assert_eq!(r.outcome, Outcome::Rejected);
        assert_eq!(r.errors, vec![("2001".to_string(), "bad".to_string())]);
        assert!(mock.requests()[0].url.contains("referenceIds=R1"));
    }
}
