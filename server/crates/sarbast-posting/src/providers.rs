//! Shared seam for real (live) provider adapters: POS terminals, Moadian, SMS panels.
//!
//! Rules every live adapter follows:
//! - OFF by default. A provider is on only when the env flag `SARBAST_LIVE_<NAME>=1` is set.
//! - Keys come only from the environment (or a file named by `<KEY>_FILE`, the keychain stand-in),
//!   never from the repo, the database or the vault.
//! - Without the flag or without every key the adapter refuses with a clear error that names the
//!   missing variables (never their values).
//! - No HTTP client is compiled in. Adapters talk through [`HttpTransport`]; the default is
//!   [`NoNetwork`], which always fails, and tests use [`MockHttp`]. A real transport is a go-live task.
use std::collections::BTreeMap;
use std::sync::Mutex;

/// One outgoing HTTP request, as plain data.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpRequest {
    pub method: &'static str,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: String,
}

/// One HTTP answer, as plain data.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpResponse {
    pub status: u16,
    pub body: String,
}

/// The only way live adapters reach the network.
pub trait HttpTransport: Send + Sync {
    fn execute(&self, req: &HttpRequest) -> std::result::Result<HttpResponse, String>;
}

/// The default transport: refuses every call.
pub struct NoNetwork;

impl HttpTransport for NoNetwork {
    fn execute(&self, req: &HttpRequest) -> std::result::Result<HttpResponse, String> {
        Err(format!(
            "provider.no_transport: no HTTP transport is compiled in; refused {} {}",
            req.method,
            req.url.split('?').next().unwrap_or("")
        ))
    }
}

/// A scripted transport for tests: answers from a queue and records every request.
#[derive(Default)]
pub struct MockHttp {
    answers: Mutex<Vec<std::result::Result<HttpResponse, String>>>,
    seen: Mutex<Vec<HttpRequest>>,
}

impl MockHttp {
    pub fn with(answers: Vec<std::result::Result<HttpResponse, String>>) -> Self {
        Self {
            answers: Mutex::new(answers.into_iter().rev().collect()),
            seen: Mutex::default(),
        }
    }
    pub fn ok(body: &str) -> std::result::Result<HttpResponse, String> {
        Ok(HttpResponse {
            status: 200,
            body: body.to_string(),
        })
    }
    pub fn requests(&self) -> Vec<HttpRequest> {
        self.seen.lock().map(|g| g.clone()).unwrap_or_default()
    }
}

impl HttpTransport for MockHttp {
    fn execute(&self, req: &HttpRequest) -> std::result::Result<HttpResponse, String> {
        if let Ok(mut g) = self.seen.lock() {
            g.push(req.clone());
        }
        self.answers
            .lock()
            .ok()
            .and_then(|mut g| g.pop())
            .unwrap_or_else(|| Err("mock: no scripted answer left".into()))
    }
}

/// Keys of one provider, read from a lookup. Values never appear in `Debug` output.
#[derive(Clone)]
pub struct LiveConfig {
    pub provider: &'static str,
    values: BTreeMap<String, String>,
}

impl std::fmt::Debug for LiveConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "LiveConfig({}, {} keys, redacted)",
            self.provider,
            self.values.len()
        )
    }
}

impl LiveConfig {
    pub fn get(&self, key: &str) -> &str {
        self.values.get(key).map(String::as_str).unwrap_or("")
    }

    /// Reads the flag and keys through `lookup`. `provider` is the lower-case code
    /// (`kavenegar`), `keys` are the env names that must all be present.
    pub fn from_lookup(
        provider: &'static str,
        keys: &[&str],
        lookup: &dyn Fn(&str) -> Option<String>,
    ) -> std::result::Result<Self, String> {
        let flag = format!("SARBAST_LIVE_{}", provider.to_ascii_uppercase());
        if lookup(&flag).as_deref() != Some("1") {
            return Err(format!(
                "provider.disabled: live {provider} is off; set {flag}=1 and the keys to turn it on"
            ));
        }
        let mut values = BTreeMap::new();
        let mut missing = Vec::new();
        for k in keys {
            let direct = lookup(k).filter(|v| !v.trim().is_empty());
            let from_file = || {
                lookup(&format!("{k}_FILE"))
                    .and_then(|p| std::fs::read_to_string(p).ok())
                    .map(|s| s.trim().to_string())
                    .filter(|v| !v.is_empty())
            };
            match direct.or_else(from_file) {
                Some(v) => {
                    values.insert((*k).to_string(), v);
                }
                None => missing.push(*k),
            }
        }
        if missing.is_empty() {
            Ok(Self { provider, values })
        } else {
            Err(format!(
                "provider.not_configured: live {provider} has no keys for {}",
                missing.join(", ")
            ))
        }
    }

    /// The same, reading the process environment.
    pub fn from_env(provider: &'static str, keys: &[&str]) -> std::result::Result<Self, String> {
        Self::from_lookup(provider, keys, &|k| std::env::var(k).ok())
    }
}

/// Escapes a value for an `application/x-www-form-urlencoded` body or query.
pub fn form_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(pairs: &'static [(&'static str, &'static str)]) -> impl Fn(&str) -> Option<String> {
        move |k| {
            pairs
                .iter()
                .find(|(n, _)| *n == k)
                .map(|(_, v)| (*v).to_string())
        }
    }

    #[test]
    fn off_by_default() {
        let e = LiveConfig::from_lookup("kavenegar", &["K"], &env(&[("K", "x")])).unwrap_err();
        assert!(e.starts_with("provider.disabled"));
    }

    #[test]
    fn missing_keys_named_without_values() {
        let e = LiveConfig::from_lookup(
            "kavenegar",
            &["A", "B"],
            &env(&[("SARBAST_LIVE_KAVENEGAR", "1"), ("A", "secret")]),
        )
        .unwrap_err();
        assert!(e.contains("B") && !e.contains("secret"));
    }

    #[test]
    fn debug_hides_values() {
        let c = LiveConfig::from_lookup(
            "smsir",
            &["A"],
            &env(&[("SARBAST_LIVE_SMSIR", "1"), ("A", "topsecret")]),
        )
        .unwrap();
        assert_eq!(c.get("A"), "topsecret");
        assert!(!format!("{c:?}").contains("topsecret"));
    }

    #[test]
    fn no_network_refuses_and_mock_records() {
        let r = HttpRequest {
            method: "GET",
            url: "https://example.invalid/x?key=1".into(),
            headers: vec![],
            body: String::new(),
        };
        let e = NoNetwork.execute(&r).unwrap_err();
        assert!(e.starts_with("provider.no_transport") && !e.contains("key=1"));
        let m = MockHttp::with(vec![MockHttp::ok("{}")]);
        assert_eq!(m.execute(&r).unwrap().status, 200);
        assert_eq!(m.requests().len(), 1);
        assert!(m.execute(&r).is_err());
    }

    #[test]
    fn form_encode_escapes() {
        assert_eq!(form_encode("a b&c"), "a%20b%26c");
    }
}
