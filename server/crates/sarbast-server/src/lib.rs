//! The Sarbast backend: the Sotun engine used as a library, the seven YAML apps of
//! `server/apps/`, and the Rust area plugins (`sb_party` ... `sb_gold`).
//!
//! `build_kernel` mirrors `sotun_server::build_kernel_from` and adds the Sarbast plugins and their
//! policy rules; `serve`, `migrate` and `provisioner` mirror `sotun serve`, `sotun migrate` and
//! `sotun provisioner`. The test kit builds the same kernel in-process.

use std::path::PathBuf;
use std::sync::Arc;

use serde_json::{Value, json};
use sotun_authz::PolicySet;
use sotun_core::Config;
use sotun_kernel::Kernel;
use sotun_model::AppDef;
use sotun_server::{AppState, Limits, load_apps, router_with};
use sotun_store::{PgStore, StepKind, StoreHandle};
use sotun_types::{Door, Error, FieldError, Result};
use sqlx::PgPool;

mod site;

/// Area keys, in plugin order. Capability ids are `sb_<key>.*`.
pub const AREAS: [&str; 9] = [
    "party", "ledger", "setup", "stock", "trade", "money", "gold", "import", "portal",
];

/// The policy file of each area crate, in [`AREAS`] order.
const AREA_POLICIES: [(&str, &str); 13] = [
    ("party", sarbast_party::POLICIES),
    ("ledger", sarbast_ledger::POLICIES),
    ("setup", sarbast_setup::POLICIES),
    ("stock", sarbast_stock::POLICIES),
    ("trade", sarbast_trade::POLICIES),
    ("money", sarbast_money::POLICIES),
    ("gold", sarbast_gold::POLICIES),
    ("assist", sarbast_agent::POLICIES),
    ("assist", sarbast_aidraft::POLICIES),
    ("assist", sarbast_nlu::POLICIES),
    ("excel", sarbast_excel::POLICIES),
    ("import", sarbast_import::POLICIES),
    ("portal", sarbast_portal::POLICIES),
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

/// Every YAML app with its policies, plus the rules of the area crates. Sotun lets an app's
/// `policies.yaml` name only `<app>.*`, so the `sb_<area>.*` rules live in
/// `crates/sarbast-<area>/policies.yaml`; each of those may name only `sb_<area>.*`.
pub fn load_definitions(cfg: &Config) -> Result<(Vec<AppDef>, PolicySet)> {
    let (apps, mut policies) = load_apps(&cfg.apps_dir)?;
    if let Some(a) = apps.iter().find(|a| !a.plugins.is_empty()) {
        return Err(Error::new(500, "config.invalid").detail(format!(
            "app `{}` declares WASM plugins; Sarbast extends apps with its Rust area crates only",
            a.app
        )));
    }
    for (area, src) in AREA_POLICIES {
        let file = format!("crates/sarbast-{area}/policies.yaml");
        let set = PolicySet::from_yaml(src, &file)?;
        lint_area_policies(area, &set, &file)?;
        policies = policies.merge(set);
    }
    Ok((apps, policies))
}

fn lint_area_policies(area: &str, set: &PolicySet, file: &str) -> Result<()> {
    let prefix = format!("sb_{area}");
    let mut errs = vec![];
    for (kind, rules) in [("permit", &set.permit), ("forbid", &set.forbid)] {
        for (i, r) in rules.iter().enumerate() {
            for pat in &r.capabilities {
                if pat.split('.').next() != Some(prefix.as_str()) {
                    errs.push(FieldError::new(
                        format!("{file}/{kind}/{i}/capabilities"),
                        "policy.foreign_capability",
                        format!("`{pat}` is not a capability of the `{prefix}` plugin"),
                    ));
                }
            }
        }
    }
    if errs.is_empty() {
        Ok(())
    } else {
        Err(Error::validation(errs))
    }
}

/// The full kernel: the Sotun system and files plugins, one engine plugin per YAML app, and the
/// Sarbast area plugins.
pub fn build_kernel(cfg: &Config, pool: &PgPool) -> Result<Kernel> {
    let (apps, policies) = load_definitions(cfg)?;
    let store = PgStore::new(
        pool.clone(),
        cfg.owner_url().map(String::from),
        apps.clone(),
    );
    let files = Arc::new(sotun_files::FileService::from_config(
        sotun_files::FilesConfig::from_env(&cfg.data_dir)?,
    )?);
    let mut b = Kernel::builder()
        .plugin(sotun_server::SystemPlugin)
        .plugin(sotun_files::FilesPlugin {
            service: files.clone(),
        })
        .resource_arc(files)
        .resource(pool.clone())
        .resource(cfg.clone())
        .resource(StoreHandle(Arc::new(store)))
        .resource(policies.clone())
        .authorizer(policies)
        .resource(sotun_mcp::AppCatalog(apps.clone()))
        .resource(sarbast_aidraft::assistant_runtime());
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
        .plugin(sarbast_aidraft::Plugin)
        .plugin(sarbast_excel::Plugin)
        .plugin(sarbast_import::Plugin)
        .plugin(sarbast_portal::Plugin)
        .build()
}

/// Load every app and build the whole kernel without a database (the pool is lazy and never
/// used). Fails on any YAML, policy or plugin error, and unless all area pings are registered.
pub async fn validate(cfg: &Config) -> Result<Value> {
    let (apps, _) = load_definitions(cfg)?;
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
    Ok(json!({
        "apps": apps.iter().map(|a| a.app.clone()).collect::<Vec<_>>(),
        "plugins": kernel.manifests().len(),
        "capabilities": kernel.capabilities(Door::Internal).len(),
    }))
}

/// The store with the owner credential, for `migrate` and `provisioner`.
async fn owner_store(cfg: &Config) -> Result<PgStore> {
    let (apps, _) = load_definitions(cfg)?;
    let pool = sotun_db::connect(&cfg.database_url, 2).await?;
    Ok(PgStore::new(
        pool,
        Some(cfg.require_owner_url()?.to_string()),
        apps,
    ))
}

/// Like `sotun migrate`: the platform migrations, then the app tables of every workspace that has
/// a schema (drops only with `allow_destructive`), then the workspaces `serve` asked for.
pub async fn migrate(cfg: &Config, allow_destructive: bool, platform_only: bool) -> Result<Value> {
    let pool = sotun_db::connect(cfg.require_owner_url()?, 2).await?;
    sotun_db::migrate(&pool).await?;
    if platform_only {
        return Ok(json!({ "platform": "migrations applied" }));
    }
    let st = owner_store(cfg).await?;
    let mut tenants = vec![];
    for t in st.tenant_schemas().await? {
        let p = st.migrate_tenant(t, allow_destructive).await?;
        let count = |k: StepKind| p.steps.iter().filter(|s| s.kind == k).count();
        let destructive = count(StepKind::Destructive);
        tenants.push(json!({
            "tenant": t,
            "applied": count(StepKind::Safe) + if allow_destructive { destructive } else { 0 },
            "skipped_destructive": if allow_destructive { 0 } else { destructive },
        }));
    }
    let provisioned = st.run_provision_once().await?;
    Ok(json!({
        "platform": "migrations applied",
        "apps": { "tenants": tenants, "provisioned": provisioned },
    }))
}

/// Like `sotun provisioner`: create the workspace schemas `serve` asks for (it holds no owner
/// credential). `once` serves the open requests and returns; otherwise it listens until Ctrl-C
/// or SIGTERM.
pub async fn provisioner(cfg: &Config, once: bool) -> Result<Value> {
    let st = owner_store(cfg).await?;
    if once {
        return Ok(json!({ "provisioned": st.run_provision_once().await? }));
    }
    st.provisioner_loop(sotun_server::shutdown()).await?;
    Ok(Value::Null)
}

/// Connect, build, bind and serve until Ctrl-C or SIGTERM. Like `sotun serve`, the server drops
/// the owner credential unless `SOTUN_SERVE_WITH_OWNER=1` (refused with `SOTUN_ENV=prod`); then
/// `provisioner` creates new workspace schemas.
pub async fn serve(cfg: Config) -> Result<()> {
    let with_owner = matches!(
        std::env::var("SOTUN_SERVE_WITH_OWNER").as_deref(),
        Ok("1" | "true" | "yes" | "on")
    );
    let cfg = sotun_server::serve_config(cfg, with_owner)?;
    let mut limits = Limits::from_env();
    // a backup with photos is far larger than any other call
    limits.large_body_capabilities = &[
        "sb_setup.backup.restore",
        "sb_setup.backup.check",
        "sb_import.file.read",
    ];
    let pool = sotun_db::connect(&cfg.database_url, limits.db_pool_max).await?;
    let kernel = build_kernel(&cfg, &pool)?;
    tracing::info!(
        capabilities = kernel.capabilities(Door::Internal).len(),
        plugins = kernel.manifests().len(),
        "kernel built"
    );
    let (apps, _) = load_definitions(&cfg)?;
    let mut notifiers: Vec<Arc<dyn sotun_notify::Notifier>> =
        vec![Arc::new(sotun_notify::LogNotifier)];
    notifiers.extend(sotun_notify::config::ChannelsConfig::from_env()?.build(&pool)?);
    let _background = sotun_engine::spawn_background(
        &kernel,
        &pool,
        apps,
        notifiers,
        sotun_jobs::Worker::new(pool.clone()),
    );
    let mcp = sotun_mcp::McpServer::new(kernel.clone()).with_max_tier(sotun_kernel::Tier::Draft);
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
        router(state, limits).into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .with_graceful_shutdown(sotun_server::shutdown())
    .await
    .map_err(|e| Error::internal().detail(e.to_string()))
}

/// Every route this server answers: Sotun's API and web app, the public customer pages, and accounts
/// from the site.
pub fn router(state: AppState, limits: Limits) -> axum::Router {
    router_with(state.clone(), limits)
        .merge(sarbast_portal::router(state))
        .merge(site::router(site::url_from_env()))
}

#[cfg(test)]
mod tests {
    use sotun_kernel::CapKind;
    use sotun_types::{Door, Principal};

    use super::*;

    /// Records that carry no money or stock, kept by the settings screens with the generic API.
    const OPEN: &[(&str, &[&str])] = &[
        ("gold.making_charge", &["create", "update", "delete"]),
        ("gold.work_group", &["create", "update", "delete"]),
        ("gold.work_kind", &["create", "update", "delete"]),
        ("party.party", &["create"]),
        ("setup.list_item", &["create", "update", "delete"]),
        ("setup.notebook_entry", &["create", "update", "delete"]),
        ("setup.occasion", &["create", "update", "delete"]),
        ("setup.review_mark", &["create"]),
    ];

    #[test]
    fn generic_writes_are_closed_except_the_plain_lists() {
        let cfg = Config::from_lookup(|k| match k {
            "SOTUN_APPS_DIR" => Some(default_apps_dir().display().to_string()),
            "SOTUN_DATABASE_URL" => Some("postgres://localhost/unused".into()),
            _ => None,
        })
        .expect("config");
        let (apps, policies) = load_definitions(&cfg).expect("definitions");
        let owner = Principal {
            user_id: Some("00000000-0000-0000-0000-000000000001".parse().unwrap()),
            tenant_id: Some("00000000-0000-0000-0000-000000000002".parse().unwrap()),
            roles: vec!["owner".into()],
            ..Principal::default()
        };
        let mut wrong = Vec::new();
        for app in &apps {
            for model in app.models.keys() {
                let name = format!("{}.{model}", app.app);
                let open = OPEN
                    .iter()
                    .find(|(m, _)| *m == name)
                    .map_or(&[][..], |o| o.1);
                for verb in ["create", "update", "delete", "restore", "import"] {
                    let id = format!("{name}.{verb}");
                    let allowed = policies.decide(&owner, &id, Door::Http).is_ok();
                    if allowed != open.contains(&verb) {
                        wrong.push(format!("{id}: allowed={allowed}"));
                    }
                }
            }
        }
        assert!(wrong.is_empty(), "{wrong:#?}");
    }

    /// Commands a read-only role (or a member without any role) may still run. The assistant's
    /// drafts are the caller's own, and confirming one runs the real command under the caller's
    /// role; a clerk may attach a scan to a document.
    const READ_ONLY_MAY: &[&str] = &[
        "sb_assist.chat.send",
        "sb_assist.draft.",
        "sb_setup.attachment.add",
    ];

    #[tokio::test]
    async fn read_only_roles_run_no_command() {
        let cfg = Config::from_lookup(|k| match k {
            "SOTUN_APPS_DIR" => Some(default_apps_dir().display().to_string()),
            "SOTUN_DATABASE_URL" => Some("postgres://localhost/unused".into()),
            _ => None,
        })
        .expect("config");
        let (_, policies) = load_definitions(&cfg).expect("definitions");
        let pool = PgPool::connect_lazy("postgres://localhost/unused").expect("lazy pool");
        let kernel = build_kernel(&cfg, &pool).expect("kernel");
        let mut wrong = Vec::new();
        for role in [
            None,
            Some("ledger.clerk"),
            Some("gold.viewer"),
            Some("money.viewer"),
            Some("party.viewer"),
            Some("setup.viewer"),
            Some("stock.viewer"),
            Some("trade.viewer"),
        ] {
            let who = Principal {
                user_id: Some("00000000-0000-0000-0000-000000000001".parse().unwrap()),
                tenant_id: Some("00000000-0000-0000-0000-000000000002".parse().unwrap()),
                roles: role.map(String::from).into_iter().collect(),
                ..Principal::default()
            };
            for c in kernel.capabilities(Door::Http) {
                if c.kind == CapKind::Command
                    && !c.id.starts_with("sotun.")
                    && !READ_ONLY_MAY.iter().any(|p| c.id.starts_with(p))
                    && policies.decide(&who, &c.id, Door::Http).is_ok()
                {
                    wrong.push(format!("{}: {}", role.unwrap_or("no role"), c.id));
                }
            }
        }
        assert!(wrong.is_empty(), "{wrong:#?}");
    }
}
