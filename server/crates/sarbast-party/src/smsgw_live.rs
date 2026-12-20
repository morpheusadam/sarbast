//! Live SMS panel adapters (Kavenegar, SMS.ir, Melipayamak) behind `SmsProvider`.
//! OFF by default, refuse without keys, never call the network on their own (see
//! `sarbast_posting::providers`). Request/response shapes: `docs/providers/sms.md` (unverified
//! fields are marked there).
use async_trait::async_trait;
use sarbast_posting::providers::{HttpRequest, HttpTransport, LiveConfig, NoNetwork, form_encode};
use serde_json::{Value, json};
use sotun_types::Result;

use crate::smsgw::SmsProvider;
use crate::util::field_err;

/// Provider codes a live SMS adapter exists for.
pub const LIVE_SMS: [&str; 3] = ["kavenegar", "smsir", "melipayamak"];

/// Env names each provider needs.
pub fn required_keys(provider: &str) -> &'static [&'static str] {
    match provider {
        "kavenegar" => &["SARBAST_KAVENEGAR_API_KEY", "SARBAST_KAVENEGAR_SENDER"],
        "smsir" => &["SARBAST_SMSIR_API_KEY", "SARBAST_SMSIR_LINE_NUMBER"],
        "melipayamak" => &[
            "SARBAST_MELIPAYAMAK_USERNAME",
            "SARBAST_MELIPAYAMAK_PASSWORD",
            "SARBAST_MELIPAYAMAK_FROM",
        ],
        _ => &[],
    }
}

pub struct LiveSms {
    name: &'static str,
    cfg: std::result::Result<LiveConfig, String>,
    http: Box<dyn HttpTransport>,
}

fn static_name(provider: &str) -> Option<&'static str> {
    LIVE_SMS.iter().copied().find(|p| *p == provider)
}

impl LiveSms {
    /// Reads the flag and keys from the environment; the transport refuses every call.
    pub fn from_env(provider: &str) -> Result<Self> {
        Self::build(provider, &|k| std::env::var(k).ok(), Box::new(NoNetwork))
    }

    /// Full control for tests: own lookup and own transport.
    pub fn build(
        provider: &str,
        lookup: &dyn Fn(&str) -> Option<String>,
        http: Box<dyn HttpTransport>,
    ) -> Result<Self> {
        let name = static_name(provider)
            .ok_or_else(|| field_err("provider", "sms.unknown_provider", "unknown SMS provider"))?;
        Ok(Self {
            name,
            cfg: LiveConfig::from_lookup(name, required_keys(name), lookup),
            http,
        })
    }

    fn request(&self, c: &LiveConfig, to: &str, body: &str) -> HttpRequest {
        let form = |pairs: &[(&str, &str)]| {
            pairs
                .iter()
                .map(|(k, v)| format!("{k}={}", form_encode(v)))
                .collect::<Vec<_>>()
                .join("&")
        };
        let ct = (
            "Content-Type".to_string(),
            "application/x-www-form-urlencoded".to_string(),
        );
        match self.name {
            "kavenegar" => HttpRequest {
                method: "POST",
                url: format!(
                    "https://api.kavenegar.com/v1/{}/sms/send.json",
                    form_encode(c.get("SARBAST_KAVENEGAR_API_KEY"))
                ),
                headers: vec![ct],
                body: form(&[
                    ("receptor", to),
                    ("sender", c.get("SARBAST_KAVENEGAR_SENDER")),
                    ("message", body),
                ]),
            },
            "smsir" => HttpRequest {
                method: "POST",
                url: "https://api.sms.ir/v1/send/bulk".into(),
                headers: vec![
                    ("Content-Type".into(), "application/json".into()),
                    (
                        "X-API-KEY".into(),
                        c.get("SARBAST_SMSIR_API_KEY").to_string(),
                    ),
                ],
                body: json!({
                    "lineNumber": c.get("SARBAST_SMSIR_LINE_NUMBER").parse::<i64>().unwrap_or(0),
                    "messageText": body,
                    "mobiles": [to],
                    "sendDateTime": Value::Null,
                })
                .to_string(),
            },
            _ => HttpRequest {
                method: "POST",
                url: "https://rest.payamak-panel.com/api/SendSMS/SendSMS".into(),
                headers: vec![ct],
                body: form(&[
                    ("username", c.get("SARBAST_MELIPAYAMAK_USERNAME")),
                    ("password", c.get("SARBAST_MELIPAYAMAK_PASSWORD")),
                    ("to", to),
                    ("from", c.get("SARBAST_MELIPAYAMAK_FROM")),
                    ("text", body),
                    ("isFlash", "false"),
                ]),
            },
        }
    }

    /// Pulls the provider receipt out of the answer; `None` means the panel refused.
    fn receipt(&self, answer: &Value) -> Option<String> {
        let s = |v: &Value| match v {
            Value::String(s) => Some(s.clone()),
            Value::Number(n) => Some(n.to_string()),
            _ => None,
        };
        match self.name {
            "kavenegar" => {
                if answer["return"]["status"].as_i64() != Some(200) {
                    return None;
                }
                let e = &answer["entries"];
                s(if e.is_array() {
                    &e[0]["messageid"]
                } else {
                    &e["messageid"]
                })
            }
            "smsir" => {
                if answer["status"].as_i64() != Some(1) {
                    return None;
                }
                s(&answer["data"]["packId"])
            }
            _ => {
                if answer["RetStatus"].as_i64() != Some(1) {
                    return None;
                }
                s(&answer["Value"])
            }
        }
    }
}

#[async_trait]
impl SmsProvider for LiveSms {
    fn name(&self) -> &'static str {
        self.name
    }

    async fn send(&self, to: &str, body: &str) -> Result<String> {
        let c = self
            .cfg
            .as_ref()
            .map_err(|m| field_err("provider", "sms.not_configured", m))?;
        let req = self.request(c, to, body);
        let res = self
            .http
            .execute(&req)
            .map_err(|m| field_err("provider", "sms.transport", &m))?;
        let answer: Value = serde_json::from_str(&res.body).unwrap_or(Value::Null);
        if res.status / 100 != 2 {
            return Err(field_err(
                "provider",
                "sms.rejected",
                "the SMS panel answered with an error status",
            ));
        }
        self.receipt(&answer).ok_or_else(|| {
            field_err(
                "provider",
                "sms.rejected",
                "the SMS panel did not accept the message",
            )
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sarbast_posting::providers::MockHttp;
    use std::sync::Arc;

    struct Shared(Arc<MockHttp>);
    impl HttpTransport for Shared {
        fn execute(
            &self,
            r: &HttpRequest,
        ) -> std::result::Result<sarbast_posting::providers::HttpResponse, String> {
            self.0.execute(r)
        }
    }

    fn lookup(p: &'static str) -> impl Fn(&str) -> Option<String> {
        move |k| {
            if k == format!("SARBAST_LIVE_{}", p.to_ascii_uppercase()) || k.starts_with("SARBAST_")
            {
                Some(if k.starts_with("SARBAST_LIVE_") {
                    "1".into()
                } else if k.ends_with("LINE_NUMBER") {
                    "3000".into()
                } else {
                    "x".to_string()
                })
            } else {
                None
            }
        }
    }

    #[tokio::test]
    async fn refuses_when_off_or_without_keys() {
        for p in LIVE_SMS {
            let a = LiveSms::from_env(p).unwrap();
            let e = a.send("09120000000", "hi").await.unwrap_err();
            assert!(format!("{e:?}").contains("provider.disabled"), "{p}");
        }
        let partial = LiveSms::build(
            "kavenegar",
            &|k| (k == "SARBAST_LIVE_KAVENEGAR").then(|| "1".to_string()),
            Box::new(NoNetwork),
        )
        .unwrap();
        let e = partial.send("0912", "hi").await.unwrap_err();
        assert!(format!("{e:?}").contains("provider.not_configured"));
    }

    #[tokio::test]
    async fn configured_but_no_transport_refuses() {
        let a = LiveSms::build("smsir", &lookup("smsir"), Box::new(NoNetwork)).unwrap();
        let e = a.send("0912", "hi").await.unwrap_err();
        assert!(format!("{e:?}").contains("provider.no_transport"));
    }

    #[tokio::test]
    async fn parses_each_panel_with_mock_http() {
        let cases = [
            (
                "kavenegar",
                r#"{"return":{"status":200,"message":"ok"},"entries":[{"messageid":8792343}]}"#,
                "8792343",
            ),
            (
                "smsir",
                r#"{"status":1,"message":"ok","data":{"packId":"p-1","messageIds":[1],"cost":1}}"#,
                "p-1",
            ),
            (
                "melipayamak",
                r#"{"Value":"123456","RetStatus":1,"StrRetStatus":"Ok"}"#,
                "123456",
            ),
        ];
        for (p, answer, want) in cases {
            let mock = Arc::new(MockHttp::with(vec![MockHttp::ok(answer)]));
            let a = LiveSms::build(p, &lookup(p), Box::new(Shared(mock.clone()))).unwrap();
            assert_eq!(a.send("09120000000", "salam").await.unwrap(), want, "{p}");
            let seen = mock.requests();
            assert_eq!(seen.len(), 1);
            assert!(seen[0].url.starts_with("https://"));
        }
    }

    #[tokio::test]
    async fn panel_refusal_is_an_error() {
        let mock = Arc::new(MockHttp::with(vec![MockHttp::ok(
            r#"{"RetStatus":2,"Value":"x"}"#,
        )]));
        let a = LiveSms::build(
            "melipayamak",
            &lookup("melipayamak"),
            Box::new(Shared(mock)),
        )
        .unwrap();
        let e = a.send("0912", "hi").await.unwrap_err();
        assert!(format!("{e:?}").contains("sms.rejected"));
    }
}
