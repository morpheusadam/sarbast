//! `sarbast-server serve | validate | migrate | provisioner`.

use clap::{Parser, Subcommand};
use sotun_core::{Config, RunEnv};

#[derive(Parser)]
#[command(
    name = "sarbast-server",
    version,
    about = "Sarbast backend (Sotun engine + Sarbast areas)"
)]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Run the HTTP server.
    Serve {
        /// Run `migrate` first (needs SOTUN_OWNER_DATABASE_URL).
        #[arg(long)]
        migrate: bool,
    },
    /// Load every app and build the whole kernel without a database. Exits 1 on any error.
    Validate,
    /// Apply platform migrations, then app tables of every workspace, then open provisioning
    /// requests (needs SOTUN_OWNER_DATABASE_URL).
    Migrate {
        /// Also run drops (tables, columns, constraints).
        #[arg(long)]
        allow_destructive: bool,
        /// Skip the app part.
        #[arg(long)]
        platform_only: bool,
    },
    /// Create the workspace schemas `serve` asks for (needs SOTUN_OWNER_DATABASE_URL; run it as its
    /// own process next to `serve`).
    Provisioner {
        /// Serve the open requests once and exit (default: keep listening).
        #[arg(long)]
        once: bool,
    },
}

fn init_logs() {
    use tracing_subscriber::EnvFilter;
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("info,sqlx=warn,tower_http=info"));
    let _ = tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_writer(std::io::stderr)
        .try_init();
}

/// A config for `validate`, which needs no database: the real one when `SOTUN_DATABASE_URL` is
/// set, otherwise a placeholder (the pool is lazy and never connects).
fn validate_config() -> sotun_types::Result<Config> {
    if std::env::var_os("SOTUN_DATABASE_URL").is_some() {
        return sarbast_server::config_from_env();
    }
    let placeholder = "postgres://validate:validate@127.0.0.1:1/validate".to_string();
    Ok(Config {
        database_url: placeholder.clone(),
        owner_database_url: placeholder,
        bind: "127.0.0.1:0".parse().expect("static address"),
        data_dir: std::env::temp_dir().join("sarbast-validate"),
        apps_dir: sarbast_server::default_apps_dir(),
        env: RunEnv::Dev,
        public_url: "http://localhost".into(),
        trust_proxy: false,
        max_tenants_per_user: 0,
    })
}

fn fail(e: &sotun_types::Error) -> ! {
    let body = serde_json::json!({ "error": e.to_string(), "detail": e });
    eprintln!("{body}");
    std::process::exit(1);
}

#[tokio::main]
async fn main() {
    init_logs();
    let cli = Cli::parse();
    match cli.cmd {
        Cmd::Validate => {
            let cfg = validate_config().unwrap_or_else(|e| fail(&e));
            match sarbast_server::validate(&cfg).await {
                Ok(summary) => println!("{summary}"),
                Err(e) => fail(&e),
            }
        }
        Cmd::Migrate {
            allow_destructive,
            platform_only,
        } => {
            let cfg = sarbast_server::config_from_env().unwrap_or_else(|e| fail(&e));
            match sarbast_server::migrate(&cfg, allow_destructive, platform_only).await {
                Ok(out) => println!("{out}"),
                Err(e) => fail(&e),
            }
        }
        Cmd::Provisioner { once } => {
            let cfg = sarbast_server::config_from_env().unwrap_or_else(|e| fail(&e));
            match sarbast_server::provisioner(&cfg, once).await {
                Ok(out) if !out.is_null() => println!("{out}"),
                Ok(_) => {}
                Err(e) => fail(&e),
            }
        }
        Cmd::Serve { migrate } => {
            let cfg = sarbast_server::config_from_env().unwrap_or_else(|e| fail(&e));
            if migrate && let Err(e) = sarbast_server::migrate(&cfg, false, false).await {
                fail(&e);
            }
            if let Err(e) = sarbast_server::serve(cfg).await {
                fail(&e);
            }
        }
    }
}
