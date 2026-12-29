use std::sync::Once;

use axum::Router;
use axum::body::Body;
use axum::http::{HeaderMap, Method, Request, StatusCode};
use serde_json::{Value, json};
use sotun_core::{Config, RunEnv};
use sotun_kernel::{Ctx, Kernel};
use sotun_server::AppState;
use sotun_types::{Door, Principal};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

pub const PASSWORD: &str = "Correct-Horse-9-battery";

/// `let Some(h) = harness!() else { return };`
///
/// Prints `SKIPPED <module>` when the test database is not configured (and panics instead when
/// `SARBAST_REQUIRE_DB` or `CI` is set).
#[macro_export]
macro_rules! harness {
    () => {{
        let h = $crate::Harness::try_new().await;
        if h.is_none() {
            $crate::skipped(module_path!());
        }
        h
    }};
}

/// Report a database test that could not run.
pub fn skipped(test: &str) {
    let msg = format!(
        "SKIPPED {test}: SARBAST_TEST_DATABASE_URL / SARBAST_TEST_OWNER_DATABASE_URL are not set \
         (run `source server/tools/test_db.sh <suffix>` first)"
    );
    let set = |k: &str| std::env::var(k).is_ok_and(|v| !v.is_empty() && v != "0");
    // CI must never pass a DB test by skipping it (mirrors Sotun TES-1 / D-REV-8).
    if set("SARBAST_REQUIRE_DB") || set("CI") {
        panic!("{msg}");
    }
    eprintln!("{msg}");
}

static MIGRATE: Once = Once::new();

/// Platform tables are migrated once per test process, on a private runtime (each test has its own
/// runtime, so a pool cannot be shared between them).
fn migrate_once(owner_url: &str) {
    let url = owner_url.to_string();
    MIGRATE.call_once(move || {
        std::thread::spawn(move || {
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .expect("runtime");
            rt.block_on(async {
                let pool = sotun_db::connect(&url, 2).await.expect("connect owner");
                sotun_db::migrate(&pool).await.expect("platform migrations");
            });
        })
        .join()
        .expect("migration thread");
    });
}

/// A failed HTTP call: status plus the problem+json `code`.
#[derive(Debug, Clone)]
pub struct ApiError {
    pub status: StatusCode,
    /// The `code` of the problem document (`entry_unbalanced`, `forbidden`, ...).
    pub code: String,
    pub body: Value,
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} {}: {}", self.status.as_u16(), self.code, self.body)
    }
}

impl std::error::Error for ApiError {}

/// One user in one workspace, with a bearer token for it.
#[derive(Clone, Debug)]
pub struct Actor {
    pub user_id: Uuid,
    pub tenant_id: Uuid,
    pub slug: String,
    pub token: String,
    pub email: String,
    pub roles: Vec<String>,
}

pub struct Harness {
    pub state: AppState,
    pub app: Router,
    pub kernel: Kernel,
    pub pool: PgPool,
    pub owner: PgPool,
    pub cfg: Config,
    /// A fresh user who owns a fresh workspace (made by `try_new`).
    pub admin: Actor,
}

impl Harness {
    /// `None` when the test database is not configured.
    pub async fn try_new() -> Option<Self> {
        let url = std::env::var("SARBAST_TEST_DATABASE_URL").ok()?;
        let owner_url = std::env::var("SARBAST_TEST_OWNER_DATABASE_URL").ok()?;
        migrate_once(&owner_url);
        let cfg = Config {
            database_url: url.clone(),
            owner_database_url: owner_url.clone(),
            bind: "127.0.0.1:0".parse().expect("static address"),
            data_dir: std::env::temp_dir().join("sarbast-test-data"),
            apps_dir: sarbast_server::default_apps_dir(),
            env: RunEnv::Dev,
            public_url: "http://localhost".into(),
            trust_proxy: false,
            max_tenants_per_user: 0,
        };
        let pool = sotun_db::connect(&url, 10).await.expect("connect app role");
        let owner = sotun_db::connect(&owner_url, 4)
            .await
            .expect("connect owner role");
        let kernel = sarbast_server::build_kernel(&cfg, &pool).expect("kernel");
        let mcp =
            sotun_mcp::McpServer::new(kernel.clone()).with_max_tier(sotun_kernel::Tier::Draft);
        let state = AppState {
            pool: pool.clone(),
            cfg: cfg.clone(),
            kernel: kernel.clone(),
            mcp,
        };
        let app = sarbast_server::router(state.clone(), sotun_server::Limits::from_env());
        let mut h = Self {
            state,
            app,
            kernel,
            pool,
            owner,
            cfg,
            admin: Actor {
                user_id: Uuid::nil(),
                tenant_id: Uuid::nil(),
                slug: String::new(),
                token: String::new(),
                email: String::new(),
                roles: vec![],
            },
        };
        h.admin = h.actor("admin").await;
        Some(h)
    }

    /// A fresh user who owns a fresh workspace.
    pub async fn actor(&self, tag: &str) -> Actor {
        let n = Uuid::new_v4().simple().to_string();
        let email = format!("{tag}-{}@example.com", &n[..12]);
        let user = sotun_auth::service::signup(&self.pool, &email, PASSWORD, tag)
            .await
            .expect("signup");
        let slug = format!("{tag}-{}", &n[..10]);
        let tenant = sotun_tenancy::service::create_tenant(&self.pool, user.id, &slug, tag, 0)
            .await
            .expect("create tenant");
        let (_, token) = sotun_auth::service::create_api_token(
            &self.pool,
            user.id,
            "test",
            Some(tenant.id),
            Some(1),
        )
        .await
        .expect("token");
        Actor {
            user_id: user.id,
            tenant_id: tenant.id,
            slug,
            token,
            email,
            roles: vec!["owner".into()],
        }
    }

    /// A second user who joins `owner`'s workspace with `roles` (through a real invite).
    pub async fn member(&self, owner: &Actor, tag: &str, roles: &[&str]) -> Actor {
        let n = Uuid::new_v4().simple().to_string();
        let tag: String = tag
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
            .collect();
        let email = format!("{tag}-{}@example.com", &n[..12]);
        let user = sotun_auth::service::signup(&self.pool, &email, PASSWORD, &tag)
            .await
            .expect("signup");
        let inviter = Principal {
            user_id: Some(owner.user_id),
            tenant_id: Some(owner.tenant_id),
            roles: vec!["owner".into()],
            operator: false,
            // In-process caller (System credential, not pinned to a workspace).
            ..Principal::default()
        };
        let role_list: Vec<String> = roles.iter().map(|r| r.to_string()).collect();
        let (_, clear) =
            sotun_tenancy::service::invite(&self.pool, &inviter, &email, role_list.clone())
                .await
                .expect("invite");
        sotun_tenancy::service::accept_invite(&self.pool, user.id, &clear)
            .await
            .expect("accept invite");
        let (_, token) = sotun_auth::service::create_api_token(
            &self.pool,
            user.id,
            "test",
            Some(owner.tenant_id),
            Some(1),
        )
        .await
        .expect("token");
        Actor {
            user_id: user.id,
            tenant_id: owner.tenant_id,
            slug: owner.slug.clone(),
            token,
            email,
            roles: role_list,
        }
    }

    /// A member of the admin's workspace holding exactly one role (`ledger.clerk`, ...).
    pub async fn as_role(&self, role: &str) -> Actor {
        self.member(&self.admin, role, &[role]).await
    }

    /// A direct-call context (Internal door, no HTTP authorisation) for library tests.
    pub fn ctx(&self, a: &Actor) -> Ctx {
        Ctx::new(
            &self.kernel,
            Principal {
                user_id: Some(a.user_id),
                tenant_id: Some(a.tenant_id),
                roles: a.roles.clone(),
                operator: false,
                ..Principal::default()
            },
            Door::Internal,
        )
    }

    /// Run a capability through the kernel directly (no HTTP layer).
    pub async fn exec(
        &self,
        a: &Actor,
        cap_id: &str,
        input: Value,
    ) -> Result<Value, sotun_types::Error> {
        self.kernel.execute(self.ctx(a), cap_id, input).await
    }

    /// Send one HTTP request through the router as `a`. Success gives the status, headers and
    /// parsed JSON body; a 4xx/5xx gives an `ApiError`.
    pub async fn send(
        &self,
        a: &Actor,
        method: Method,
        path: &str,
        body: Option<Value>,
        headers: &[(&str, String)],
    ) -> Result<(StatusCode, HeaderMap, Value), ApiError> {
        let mut req = Request::builder()
            .method(method)
            .uri(path)
            .header("authorization", format!("Bearer {}", a.token));
        for (k, v) in headers {
            req = req.header(*k, v);
        }
        let body = match body {
            Some(v) => {
                req = req.header("content-type", "application/json");
                Body::from(v.to_string())
            }
            None => Body::empty(),
        };
        let mut req = req.body(body).expect("request");
        req.extensions_mut()
            .insert(axum::extract::ConnectInfo(std::net::SocketAddr::from((
                [127, 0, 0, 1],
                40000,
            ))));
        let resp = self
            .app
            .clone()
            .oneshot(req)
            .await
            .expect("router is infallible");
        let status = resp.status();
        let hdrs = resp.headers().clone();
        let bytes = axum::body::to_bytes(resp.into_body(), 32 * 1024 * 1024)
            .await
            .expect("body");
        let value: Value = if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes)
                .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()))
        };
        if status.is_client_error() || status.is_server_error() {
            let code = value
                .get("code")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            return Err(ApiError {
                status,
                code,
                body: value,
            });
        }
        Ok((status, hdrs, value))
    }

    /// An unauthenticated GET (`/healthz`, ...): the status and parsed body.
    pub async fn get_anon(&self, path: &str) -> (StatusCode, Value) {
        let mut req = Request::builder()
            .method(Method::GET)
            .uri(path)
            .body(Body::empty())
            .expect("request");
        req.extensions_mut()
            .insert(axum::extract::ConnectInfo(std::net::SocketAddr::from((
                [127, 0, 0, 1],
                40001,
            ))));
        let resp = self
            .app
            .clone()
            .oneshot(req)
            .await
            .expect("router is infallible");
        let status = resp.status();
        let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024)
            .await
            .expect("body");
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    /// `POST /api/v1/t/{slug}/cap/{id}` and return the output.
    pub async fn call(&self, a: &Actor, cap_id: &str, input: Value) -> Result<Value, ApiError> {
        let path = format!("/api/v1/t/{}/cap/{}", a.slug, cap_id);
        self.send(a, Method::POST, &path, Some(input), &[])
            .await
            .map(|(_, _, v)| v)
    }

    fn crud_path(a: &Actor, app: &str, model: &str) -> String {
        format!("/api/v1/t/{}/{}/{}", a.slug, app, model)
    }

    /// `POST /api/v1/t/{slug}/{app}/{model}` with `fields`.
    pub async fn create(
        &self,
        a: &Actor,
        app: &str,
        model: &str,
        fields: Value,
    ) -> Result<Value, ApiError> {
        let path = Self::crud_path(a, app, model);
        self.send(a, Method::POST, &path, Some(fields), &[])
            .await
            .map(|(_, _, v)| v)
    }

    /// `GET /api/v1/t/{slug}/{app}/{model}/{id}`.
    pub async fn get(
        &self,
        a: &Actor,
        app: &str,
        model: &str,
        id: &str,
    ) -> Result<Value, ApiError> {
        let path = format!("{}/{id}", Self::crud_path(a, app, model));
        self.send(a, Method::GET, &path, None, &[])
            .await
            .map(|(_, _, v)| v)
    }

    /// `GET .../{app}/{model}?filter=...`; returns the `items`.
    pub async fn list(
        &self,
        a: &Actor,
        app: &str,
        model: &str,
        filter: Option<Value>,
    ) -> Result<Vec<Value>, ApiError> {
        let mut path = format!("{}?limit=200", Self::crud_path(a, app, model));
        if let Some(f) = filter {
            path.push_str("&filter=");
            path.push_str(&url_encode(&f.to_string()));
        }
        let (_, _, v) = self.send(a, Method::GET, &path, None, &[]).await?;
        Ok(v.get("items")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default())
    }

    /// `PATCH .../{id}` with `If-Match` set to `version`.
    pub async fn patch(
        &self,
        a: &Actor,
        app: &str,
        model: &str,
        id: &str,
        version: i64,
        fields: Value,
    ) -> Result<Value, ApiError> {
        let path = format!("{}/{id}", Self::crud_path(a, app, model));
        self.send(
            a,
            Method::PATCH,
            &path,
            Some(fields),
            &[("if-match", format!("\"{version}\""))],
        )
        .await
        .map(|(_, _, v)| v)
    }

    /// `DELETE .../{id}` with `If-Match` set to `version`.
    pub async fn delete(
        &self,
        a: &Actor,
        app: &str,
        model: &str,
        id: &str,
        version: i64,
    ) -> Result<Value, ApiError> {
        let path = format!("{}/{id}", Self::crud_path(a, app, model));
        self.send(
            a,
            Method::DELETE,
            &path,
            None,
            &[("if-match", format!("\"{version}\""))],
        )
        .await
        .map(|(_, _, v)| v)
    }

    /// Ping every `sb_<area>.health.ping`; returns the areas that answered `ok`.
    pub async fn ping_all(&self, a: &Actor) -> Vec<String> {
        let mut ok = Vec::new();
        for area in sarbast_server::AREAS {
            let out = self
                .call(a, &format!("sb_{area}.health.ping"), json!({}))
                .await
                .unwrap_or_else(|e| panic!("ping {area}: {e}"));
            if out["ok"] == json!(true) && out["area"] == json!(area) {
                ok.push(area.to_string());
            }
        }
        ok
    }
}

/// Percent-encode a query value.
fn url_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 2);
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
