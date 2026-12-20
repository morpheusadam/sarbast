//! Live card-terminal adapter skeletons (Sadad, Behpardakht/Mellat, PEC/Parsian) behind
//! `PosTerminal`. OFF by default (`SARBAST_LIVE_<NAME>=1` plus keys), never call the network on
//! their own. Each bank's real PC-POS protocol is unverified; the shared shape here is a local
//! bridge service reached over HTTP. Notes and sources: `docs/providers/pos.md`.
use sarbast_posting::providers::{HttpRequest, HttpTransport, LiveConfig, NoNetwork};
use serde_json::{Value, json};

use crate::pos::{Outcome, PosRequest, PosTerminal};

pub const LIVE_POS: [&str; 3] = ["sadad", "behpardakht", "pec"];

fn keys(provider: &str) -> [&'static str; 2] {
    match provider {
        "sadad" => ["SARBAST_SADAD_BRIDGE_URL", "SARBAST_SADAD_MERCHANT_ID"],
        "behpardakht" => [
            "SARBAST_BEHPARDAKHT_BRIDGE_URL",
            "SARBAST_BEHPARDAKHT_MERCHANT_ID",
        ],
        _ => ["SARBAST_PEC_BRIDGE_URL", "SARBAST_PEC_MERCHANT_ID"],
    }
}

/// PEC PC-POS amount field as reverse-engineered by a public library: `AM` + 3-digit length +
/// digits (rial). UNVERIFIED against the bank's own document.
pub fn pec_amount_field(amount_minor: i128) -> String {
    let a = amount_minor.to_string();
    format!("AM{:0>3}{a}", a.len())
}

pub struct LivePos {
    name: &'static str,
    cfg: std::result::Result<LiveConfig, String>,
    http: Box<dyn HttpTransport>,
}

impl LivePos {
    pub fn from_env(provider: &str) -> Option<Self> {
        Self::build(provider, &|k| std::env::var(k).ok(), Box::new(NoNetwork))
    }

    pub fn build(
        provider: &str,
        lookup: &dyn Fn(&str) -> Option<String>,
        http: Box<dyn HttpTransport>,
    ) -> Option<Self> {
        let name = LIVE_POS.iter().copied().find(|p| *p == provider)?;
        Some(Self {
            name,
            cfg: LiveConfig::from_lookup(name, &keys(name), lookup),
            http,
        })
    }

    fn call(&self, op: &str, req: &PosRequest) -> std::result::Result<Outcome, String> {
        let c = self.cfg.as_ref().map_err(Clone::clone)?;
        let k = keys(self.name);
        let mut body = json!({
            "merchant_id": c.get(k[1]),
            "terminal_id": req.terminal_id,
            "trace_no": req.trace_no,
            "amount": req.amount_minor.to_string(),
            "reference": req.attempt.to_string(),
        });
        if self.name == "pec" {
            body["tlv"] = Value::String(pec_amount_field(req.amount_minor));
        }
        let http_req = HttpRequest {
            method: "POST",
            url: format!("{}/{op}", c.get(k[0]).trim_end_matches('/')),
            headers: vec![("Content-Type".into(), "application/json".into())],
            body: body.to_string(),
        };
        let res = self.http.execute(&http_req)?;
        if res.status / 100 != 2 {
            return Err(format!("pos.http: bridge answered status {}", res.status));
        }
        Ok(parse(&res.body))
    }
}

/// Reads a bridge answer (UNVERIFIED shape).
pub fn parse(body: &str) -> Outcome {
    let v: Value = serde_json::from_str(body).unwrap_or(Value::Null);
    let s = |k: &str| v[k].as_str().unwrap_or("").to_string();
    match v["status"].as_str() {
        Some("approved") => Outcome::Approved {
            rrn: s("rrn"),
            trace_no: s("trace_no"),
            masked_card: s("masked_card"),
            terminal_id: s("terminal_id"),
        },
        Some("declined") => Outcome::Declined {
            reason: s("reason"),
        },
        Some("timeout") => Outcome::TimedOut,
        Some("cancelled") => Outcome::Cancelled,
        _ => Outcome::Waiting,
    }
}

impl PosTerminal for LivePos {
    fn begin(&self, req: &PosRequest) -> std::result::Result<Outcome, String> {
        self.call("sale", req)
    }
    fn poll(&self, req: &PosRequest) -> std::result::Result<Outcome, String> {
        self.call("status", req)
    }
    fn cancel(&self, req: &PosRequest) -> std::result::Result<Outcome, String> {
        self.call("cancel", req)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sarbast_posting::providers::{HttpResponse, MockHttp};
    use std::sync::Arc;
    use uuid::Uuid;

    struct Shared(Arc<MockHttp>);
    impl HttpTransport for Shared {
        fn execute(&self, r: &HttpRequest) -> std::result::Result<HttpResponse, String> {
            self.0.execute(r)
        }
    }

    fn req() -> PosRequest {
        PosRequest {
            attempt: Uuid::nil(),
            amount_minor: 125_000,
            terminal_id: "T1".into(),
            trace_no: "000001".into(),
            scenario: String::new(),
        }
    }

    fn on(k: &str) -> Option<String> {
        k.starts_with("SARBAST_").then(|| {
            if k.ends_with("BRIDGE_URL") {
                "http://bridge.invalid".into()
            } else {
                "1".into()
            }
        })
    }

    #[test]
    fn pec_field_matches_public_library_layout() {
        assert_eq!(pec_amount_field(125_000), "AM006125000");
    }

    #[test]
    fn off_by_default_for_all_banks() {
        for p in LIVE_POS {
            let t = LivePos::from_env(p).unwrap();
            assert!(
                t.begin(&req())
                    .unwrap_err()
                    .starts_with("provider.disabled"),
                "{p}"
            );
            assert!(t.poll(&req()).is_err() && t.cancel(&req()).is_err());
        }
        assert!(LivePos::from_env("nope").is_none());
    }

    #[test]
    fn keyed_without_transport_refuses() {
        let t = LivePos::build("sadad", &on, Box::new(NoNetwork)).unwrap();
        assert!(
            t.begin(&req())
                .unwrap_err()
                .starts_with("provider.no_transport")
        );
    }

    #[test]
    fn mock_bridge_answers_map_to_outcomes() {
        let mock = Arc::new(MockHttp::with(vec![
            MockHttp::ok(r#"{"status":"waiting"}"#),
            MockHttp::ok(
                r#"{"status":"approved","rrn":"123","trace_no":"000001","masked_card":"**** 1111","terminal_id":"T1"}"#,
            ),
            MockHttp::ok(r#"{"status":"declined","reason":"no funds"}"#),
        ]));
        let t = LivePos::build("pec", &on, Box::new(Shared(mock.clone()))).unwrap();
        assert_eq!(t.begin(&req()).unwrap(), Outcome::Waiting);
        assert!(matches!(t.poll(&req()).unwrap(), Outcome::Approved { .. }));
        assert!(matches!(
            t.cancel(&req()).unwrap(),
            Outcome::Declined { .. }
        ));
        let seen = mock.requests();
        assert!(seen[0].url.ends_with("/sale") && seen[0].body.contains("AM006125000"));
    }
}
