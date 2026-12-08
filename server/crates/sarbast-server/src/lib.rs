//! The Sarbast backend: the Sotun engine used as a library, the seven YAML apps of
//! `server/apps/`, and the seven Rust area plugins (`sb_party` ... `sb_gold`).
//!
//! `build_kernel` mirrors `sotun_server::build_kernel` and adds the Sarbast plugins; `serve`
//! mirrors `sotun_server::serve`. The test kit builds the same kernel in-process.

use std::path::PathBuf;
use std::sync::Arc;

use sotun_core::Config;
use sotun_kernel::Kernel;
use sotun_server::{AppState, Limits, load_apps, router_with};
use sotun_store::{PgStore, StoreHandle};
use sotun_types::{Door, Error, Result};
use sqlx::PgPool;

/// Area keys, in plugin order. Capability ids are `sb_<key>.*`.
pub const AREAS: [&str; 7] = [
    "party", "ledger", "setup", "stock", "trade", "money", "gold",
];

/// `server/apps` of this checkout (resolved at compile time, so tests and `cargo run` work from
/// any directory).
pub fn default_apps_dir() -> PathBuf {
    PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../apps"))
}

/// `Config::from_env()`, except that an unset `SOTUN_APPS_DIR` points at [`default_apps_dir`]
/// instead of `./apps`. Set from here (not with `set_var`, which is `unsafe` in edition 2024).
pub fn config_from_env() -> Result<Config> {
    let mut cfg = Config::from_env()?;
    if std::env::var("SOTUN_APPS_DIR").map_or(true, |v| v.trim().is_empty()) {
        cfg.apps_dir = default_apps_dir();
    }
    Ok(cfg)
}

/// The full kernel: the Sotun system plugin, one engine plugin per YAML app, and the seven
/// Sarbast plugins.
pub fn build_kernel(cfg: &Config, pool: &PgPool) -> Result<Kernel> {
    let (apps, policies) = load_apps(&cfg.apps_dir)?;
    let store = PgStore::new(
        pool.clone(),
        Some(cfg.owner_database_url.clone()),
        apps.clone(),
    );
    let mut b = Kernel::builder()
        .plugin(sotun_server::SystemPlugin)
        .resource(pool.clone())
        .resource(cfg.clone())
        .resource(StoreHandle(Arc::new(store)))
        .resource(policies.clone())
        .authorizer(policies)
        .resource(sotun_mcp::AppCatalog(apps.clone()));
    for app in apps {
        b = b.plugin(sotun_engine::AppPlugin::new(app));
    }
    b.plugin(sarbast_party::Plugin)
        .plugin(sarbast_ledger::Plugin)
        .plugin(sarbast_setup::Plugin)
        .plugin(sarbast_stock::Plugin)
        .plugin(sarbast_trade::Plugin)
        .plugin(sarbast_money::Plugin)
        .plugin(sarbast_gold::Plugin)
        .build()
}

/// Load every app and build the whole kernel without a database (the pool is lazy and never
/// used). Fails on any YAML, policy or plugin error, and unless all seven pings are registered.
pub async fn validate(cfg: &Config) -> Result<serde_json::Value> {
    let (apps, _) = load_apps(&cfg.apps_dir)?;
    let pool = sqlx::postgres::PgPoolOptions::new().connect_lazy(&cfg.database_url)?;
    let kernel = build_kernel(cfg, &pool)?;
    let missing: Vec<&str> = AREAS
        .iter()
        .copied()
        .filter(|a| kernel.capability(&format!("sb_{a}.health.ping")).is_none())
        .collect();
    if !missing.is_empty() {
        return Err(Error::internal().detail(format!(
            "area plugins without a health.ping capability: {}",
            missing.join(", ")
        )));
    }
    Ok(serde_json::json!({
        "apps": apps.iter().map(|a| a.app.clone()).collect::<Vec<_>>(),
        "plugins": kernel.manifests().len(),
        "capabilities": kernel.capabilities(Door::Internal).len(),
    }))
}

/// Apply the platform migrations with the owner role (the app tables of each workspace are
/// created by the engine on first use).
pub async fn migrate(cfg: &Config) -> Result<()> {
    let pool = sotun_db::connect(&cfg.owner_database_url, 2).await?;
    sotun_db::migrate(&pool).await
}

/// Connect, build, bind and serve until Ctrl-C or SIGTERM.
pub async fn serve(cfg: Config) -> Result<()> {
    let limits = Limits::from_env();
    let pool = sotun_db::connect(&cfg.database_url, limits.db_pool_max).await?;
    let kernel = build_kernel(&cfg, &pool)?;
    tracing::info!(
        capabilities = kernel.capabilities(Door::Internal).len(),
        plugins = kernel.manifests().len(),
        "kernel built"
    );
    let (apps, _) = load_apps(&cfg.apps_dir)?;
    let _background = sotun_engine::spawn_background(
        &kernel,
        &pool,
        apps,
        vec![Arc::new(sotun_notify::LogNotifier)],
        sotun_jobs::Worker::new(pool.clone()),
    );
    let mcp = sotun_mcp::McpServer::new(kernel.clone());
    let state = AppState {
        pool,
        cfg: cfg.clone(),
        kernel,
        mcp,
    };
    let listener = tokio::net::TcpListener::bind(cfg.bind)
        .await
        .map_err(|e| Error::unavailable().detail(format!("bind {}: {e}", cfg.bind)))?;
    tracing::info!(bind = %cfg.bind, "sarbast listening");
    axum::serve(
        listener,
        router_with(state, limits).into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown())
    .await
    .map_err(|e| Error::internal().detail(e.to_string()))
}

async fn shutdown() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let term = async {
        if let Ok(mut s) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            s.recv().await;
        }
    };
    #[cfg(not(unix))]
    let term = std::future::pending::<()>();
    tokio::select! { _ = ctrl_c => {}, _ = term => {} }
}
