//! HTTP transport seam. Providers talk through `HttpTransport`; production uses reqwest, tests use
//! recorded fixtures, so no test ever touches a network.
use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::Duration;

use serde::Deserialize;
use serde_json::Value;

use crate::secret::Secret;
use crate::types::ProviderError;

#[derive(Debug, Clone)]
pub struct HttpResponse {
    pub status: u16,
    pub body: String,
    /// Seconds from a numeric `Retry-After` header (an HTTP-date form is ignored).
    pub retry_after: Option<u64>,
}

#[async_trait::async_trait]
pub trait HttpTransport: Send + Sync {
    async fn post_json(
        &self,
        url: &str,
        headers: &[(String, String)],
        body: &Value,
    ) -> Result<HttpResponse, ProviderError>;
}

/// Turn an HTTP status >= 400 into a `ProviderError::Status`. The body is cut to 300 characters
/// and the key (when given) is scrubbed out first, so no error text can carry it.
pub fn status_error(resp: &HttpResponse, key: Option<&Secret>) -> ProviderError {
    let body = match key {
        Some(k) => k.scrub(&resp.body),
        None => resp.body.clone(),
    };
    ProviderError::Status {
        status: resp.status,
        body: body.chars().take(300).collect(),
        retry_after: resp.retry_after,
    }
}

/// The real transport. Built lazily so a missing TLS setup only hurts hosted https endpoints.
pub struct ReqwestTransport {
    timeout: Duration,
}

impl ReqwestTransport {
    pub fn new(timeout: Duration) -> Self {
        Self { timeout }
    }
}

impl Default for ReqwestTransport {
    fn default() -> Self {
        Self::new(Duration::from_secs(120))
    }
}

#[async_trait::async_trait]
impl HttpTransport for ReqwestTransport {
    async fn post_json(
        &self,
        url: &str,
        headers: &[(String, String)],
        body: &Value,
    ) -> Result<HttpResponse, ProviderError> {
        let client = reqwest::Client::builder()
            .timeout(self.timeout)
            .build()
            .map_err(|e| ProviderError::Transport(e.to_string()))?;
        let mut req = client.post(url).json(body);
        for (k, v) in headers {
            req = req.header(k.as_str(), v.as_str());
        }
        let resp = req
            .send()
            .await
            .map_err(|e| ProviderError::Transport(e.to_string()))?;
        let status = resp.status().as_u16();
        let retry_after = resp
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.trim().parse::<u64>().ok());
        let body = resp
            .text()
            .await
            .map_err(|e| ProviderError::Transport(e.to_string()))?;
        Ok(HttpResponse {
            status,
            body,
            retry_after,
        })
    }
}

/// One recorded exchange: the request path it answers and the response to replay.
#[derive(Debug, Clone, Deserialize)]
pub struct Fixture {
    /// The URL must end with this (for example `/api/chat`).
    pub expect_path: String,
    pub status: u16,
    pub response: Value,
    /// Replayed as the `Retry-After` header (seconds).
    #[serde(default)]
    pub retry_after: Option<u64>,
}

#[derive(Debug, Clone)]
pub struct RecordedRequest {
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Value,
}

/// Replays fixtures in order and records every request, for conformance tests.
pub struct FixtureTransport {
    queue: Mutex<VecDeque<Fixture>>,
    seen: Mutex<Vec<RecordedRequest>>,
}

#[derive(Deserialize)]
struct FixtureFile {
    fixtures: Vec<Fixture>,
}

impl FixtureTransport {
    pub fn new(fixtures: Vec<Fixture>) -> Self {
        Self {
            queue: Mutex::new(fixtures.into()),
            seen: Mutex::new(Vec::new()),
        }
    }
    /// Parse `{"fixtures":[{"expect_path":..,"status":..,"response":..}]}`.
    pub fn from_json(text: &str) -> Result<Self, String> {
        let f: FixtureFile = serde_json::from_str(text).map_err(|e| e.to_string())?;
        Ok(Self::new(f.fixtures))
    }
    pub fn requests(&self) -> Vec<RecordedRequest> {
        self.seen.lock().expect("fixture lock").clone()
    }
    pub fn remaining(&self) -> usize {
        self.queue.lock().expect("fixture lock").len()
    }
}

#[async_trait::async_trait]
impl HttpTransport for FixtureTransport {
    async fn post_json(
        &self,
        url: &str,
        headers: &[(String, String)],
        body: &Value,
    ) -> Result<HttpResponse, ProviderError> {
        self.seen
            .lock()
            .expect("fixture lock")
            .push(RecordedRequest {
                url: url.to_string(),
                headers: headers.to_vec(),
                body: body.clone(),
            });
        let next = self.queue.lock().expect("fixture lock").pop_front();
        let Some(f) = next else {
            return Err(ProviderError::Transport("no fixture left".into()));
        };
        if !url.ends_with(&f.expect_path) {
            return Err(ProviderError::Transport(format!(
                "fixture expected path {} but the request went to {url}",
                f.expect_path
            )));
        }
        let body = match &f.response {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        };
        Ok(HttpResponse {
            status: f.status,
            body,
            retry_after: f.retry_after,
        })
    }
}
