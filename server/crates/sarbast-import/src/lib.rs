//! `sb_import`: takes over the books of another program. First source: Zhmeryar, from its own
//! backup (`.sql`) or its full export (`.jsonl.gz`).
//!
//! `file.read` parses the file and answers a preview; nothing is written. `file.commit` books one
//! shop of it in a background task, in one transaction; `status` tells how far it is. The same
//! shop is never booked twice (`setup.import_run`).

pub mod run;
pub mod shop;
pub mod source;

use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::{Arc, LazyLock, Mutex, PoisonError};
use std::time::{Duration, Instant};

use base64::Engine as _;
use rust_decimal::Decimal;
use sarbast_posting::st;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sotun_kernel::{CapabilityDescriptor, Ctx, Manifest, Registrar, Tier, handler};
use sotun_types::{Error, Result};
use uuid::Uuid;

use crate::run::{Progress, Run};
use crate::shop::Shop;
use crate::source::Source;

/// The area key used in output of `health.ping`.
pub const AREA: &str = "import";
/// The plugin id; every capability of this crate starts with `sb_import.`.
pub const ID: &str = "sb_import";
/// Policy rules for this crate's capabilities, merged by `sarbast-server`.
pub const POLICIES: &str = include_str!("../policies.yaml");

/// How long a file that was read waits for its owner to say yes.
const KEEP: Duration = Duration::from_secs(60 * 60);

/// The kernel plugin of this area. Registered by `sarbast-server`.
pub struct Plugin;

enum State {
    /// Read, nothing written.
    Ready,
    Running,
    /// Booked; the report.
    Done(Value),
    /// Nothing was written: the two sets of books do not agree. The report says where.
    Differences(Value),
    Failed(Error),
}

struct Job {
    tenant: Option<Uuid>,
    at: Instant,
    hash: String,
    source: Arc<Source>,
    progress: Arc<Progress>,
    state: State,
}

// shortcut: files wait in the memory of this one process, move them to a table when the server
// ever runs as more than one
static JOBS: LazyLock<Mutex<HashMap<Uuid, Job>>> = LazyLock::new(Mutex::default);

fn jobs() -> std::sync::MutexGuard<'static, HashMap<Uuid, Job>> {
    JOBS.lock().unwrap_or_else(PoisonError::into_inner)
}

fn refuse(code: &'static str, why: &str) -> Error {
    Error::unprocessable(code).detail(why.to_string())
}

fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or("").trim()
}

fn key(s: &Shop<'_>) -> String {
    let c = s.company;
    format!("zhmeryar:{}:{}", c.id, c.created_at)
}

async fn before(ctx: &Ctx, key: &str) -> Result<Option<sotun_store::Record>> {
    st::find_one(ctx, "setup", "import_run", json!({ "key": key })).await
}

/// Parse the file and show what is in it.
async fn read(ctx: &Ctx, i: &Value) -> Result<Value> {
    let data = base64::engine::general_purpose::STANDARD
        .decode(text(i, "data"))
        .map_err(|_| refuse("import.damaged", "the file did not arrive whole"))?;
    let (hash, source) = tokio::task::spawn_blocking(move || {
        let hash = Sha256::digest(&data);
        let hash = hash.iter().map(|b| format!("{b:02x}")).collect::<String>();
        source::read(&data).map(|s| (hash, s))
    })
    .await
    .map_err(|_| refuse("import.damaged", "the file could not be read"))??;
    let mut shops = Vec::new();
    for c in &source.tables.companies {
        let Some(s) = Shop::of(&source, c.id) else {
            continue;
        };
        let (mut v, k) = (s.preview(), key(&s));
        if let Some(r) = before(ctx, &k).await? {
            v["already"] = json!(st::str_of(&r, "date"));
        }
        shops.push(v);
    }
    let token = Uuid::new_v4();
    let tenant = ctx.principal.tenant_id;
    let mut all = jobs();
    // one waiting file per workspace: a new one replaces it
    all.retain(|_, j| {
        matches!(j.state, State::Running) || (j.at.elapsed() < KEEP && j.tenant != tenant)
    });
    all.insert(
        token,
        Job {
            tenant,
            at: Instant::now(),
            hash,
            source: Arc::new(source),
            progress: Arc::default(),
            state: State::Ready,
        },
    );
    Ok(json!({ "token": token, "shops": shops }))
}

fn token(i: &Value) -> Result<Uuid> {
    text(i, "token").parse().map_err(|_| gone())
}

fn gone() -> Error {
    refuse("import.gone", "choose the file again")
}

/// Start booking one shop of a file that was read.
async fn commit(ctx: &Ctx, i: &Value) -> Result<Value> {
    let token = token(i)?;
    let shop: i64 = text(i, "shop_id").parse().map_err(|_| gone())?;
    let rate = match text(i, "rate") {
        "" => None,
        r => Some(
            (r.parse::<Decimal>().ok())
                .filter(|r| *r > Decimal::ZERO)
                .ok_or_else(|| refuse("import.rate_needed", "give the rate of the dollar"))?,
        ),
    };
    let accept = i["accept"].as_bool().unwrap_or(false);
    let unknown = match text(i, "unknown_name") {
        "" => "Unknown payer".to_string(),
        n => n.chars().take(200).collect(),
    };
    let tenant = ctx.principal.tenant_id;
    let (source, progress, hash) = {
        let mut all = jobs();
        if (all.iter())
            .any(|(k, j)| *k != token && j.tenant == tenant && matches!(j.state, State::Running))
        {
            return Err(refuse("import.running", "another import is running"));
        }
        let j = (all.get_mut(&token))
            .filter(|j| j.tenant == tenant)
            .ok_or_else(gone)?;
        // a second click, or a retry of a lost answer, joins the run that is on its way
        if matches!(j.state, State::Running | State::Done(_)) {
            return Ok(json!({ "ok": true }));
        }
        if Shop::of(&j.source, shop).is_none() {
            return Err(gone());
        }
        j.state = State::Running;
        (j.source.clone(), j.progress.clone(), j.hash.clone())
    };
    let mut ctx = ctx.clone();
    // one key for thousands of documents would make every one after the first a replay
    ctx.idempotency_key = None;
    tokio::spawn(async move {
        // a task of its own, so that a panic in it still ends the run
        let work = tokio::spawn(async move {
            book(&ctx, &source, shop, rate, accept, unknown, &hash, &progress).await
        });
        let state = match work.await {
            Ok(Ok(s)) => s,
            Ok(Err(e)) => {
                tracing::warn!(code = %e.code, detail = ?e.detail, "import refused");
                State::Failed(e)
            }
            Err(e) => {
                tracing::error!(error = %e, "import stopped");
                State::Failed(Error::internal())
            }
        };
        if let Some(j) = jobs().get_mut(&token) {
            j.state = state;
        }
    });
    Ok(json!({ "ok": true }))
}

#[allow(clippy::too_many_arguments)]
async fn book(
    ctx: &Ctx,
    source: &Source,
    shop: i64,
    rate: Option<Decimal>,
    accept: bool,
    unknown: String,
    hash: &str,
    progress: &Progress,
) -> Result<State> {
    let shop = Shop::of(source, shop).ok_or_else(gone)?;
    let key = key(&shop);
    if let Some(r) = before(ctx, &key).await? {
        return Ok(State::Done(r.get("report").cloned().unwrap_or_default()));
    }
    let mut found = None;
    let out = sotun_engine::unit(ctx, async {
        let run = Run::prepare(ctx, &shop, rate, unknown, progress).await?;
        let report = Box::pin(run.book()).await?;
        if report["differences"] != json!(0) && !accept {
            found = Some(report);
            return Err(refuse("import.differences", "the books do not agree"));
        }
        let r = json!({
            "key": key,
            "source": "zhmeryar",
            "shop": shop.company.name.chars().take(200).collect::<String>(),
            "file_hash": hash,
            "date": sarbast_posting::clock::today(ctx).await?,
            "report": report,
        });
        st::create(ctx, "setup", "import_run", &st::rec(r), &[]).await?;
        Ok(report)
    })
    .await;
    match (out, found) {
        (Ok(report), _) => Ok(State::Done(report)),
        (Err(_), Some(report)) => Ok(State::Differences(report)),
        (Err(e), None) => Err(e),
    }
}

/// How far a run is.
fn status(ctx: &Ctx, i: &Value) -> Result<Value> {
    let token = token(i)?;
    let all = jobs();
    let j = (all.get(&token))
        .filter(|j| j.tenant == ctx.principal.tenant_id)
        .ok_or_else(gone)?;
    let (state, report, error) = match &j.state {
        State::Ready => ("ready", None, None),
        State::Running => ("running", None, None),
        State::Done(r) => ("done", Some(r), None),
        State::Differences(r) => ("differences", Some(r), None),
        State::Failed(e) => (
            "failed",
            None,
            Some(json!({ "code": e.code, "detail": e.detail })),
        ),
    };
    Ok(json!({
        "state": state,
        "done": j.progress.done.load(Ordering::Relaxed),
        "total": j.progress.total.load(Ordering::Relaxed),
        "report": report,
        "error": error,
    }))
}

fn closed(required: &[&str], optional: &[&str]) -> Value {
    let props: serde_json::Map<String, Value> = (required.iter().chain(optional))
        .map(|k| ((*k).to_string(), json!({})))
        .collect();
    json!({
        "type": "object", "additionalProperties": false,
        "required": required, "properties": props,
    })
}

impl sotun_kernel::Plugin for Plugin {
    fn manifest(&self) -> Manifest {
        Manifest {
            id: ID.into(),
            version: env!("CARGO_PKG_VERSION").into(),
            title: "Sarbast import".into(),
            depends_on: ["setup", "party", "stock", "money", "trade", "ledger"]
                .map(Into::into)
                .to_vec(),
        }
    }

    fn build(&self, r: &mut Registrar) -> Result<()> {
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_import.health.ping",
                "Area health ping",
                closed(&[], &[]),
            )
            .describe("Answers when the import area is loaded."),
            handler(|ctx: Ctx, _: Value| async move {
                Ok(json!({ "ok": true, "area": AREA, "tenant_id": ctx.principal.tenant_id }))
            }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_import.file.read",
                "Read the file of another program",
                Tier::Draft,
                closed(&["data"], &[]),
            )
            .describe("Reads a Zhmeryar backup or export (base64) and answers what is in it."),
            handler(|ctx: Ctx, i: Value| async move { read(&ctx, &i).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::command(
                "sb_import.file.commit",
                "Take over the books of a file",
                Tier::Post,
                closed(&["token", "shop_id"], &["rate", "accept", "unknown_name"]),
            )
            .describe("Starts booking one shop of a file that was read; all of it or nothing."),
            handler(|ctx: Ctx, i: Value| async move { commit(&ctx, &i).await }),
        );
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_import.file.status",
                "How far an import is",
                closed(&["token"], &[]),
            )
            .describe("State, progress and, at the end, the comparison of both sets of books."),
            handler(|ctx: Ctx, i: Value| async move { status(&ctx, &i) }),
        );
        Ok(())
    }
}
