//! `sb_import`: takes over the books of another program. First source: Zhmeryar, from its own
//! backup (`.sql`) or its full export (`.jsonl.gz`).
//!
//! `file.read` parses the file and answers a preview; nothing is written. `file.commit` books one
//! shop of it in a background task, in one transaction; `status` tells how far it is. The same
//! shop is never booked twice (`setup.import_run`).

pub mod run;
pub mod shop;
pub mod source;

use std::collections::{HashMap, HashSet};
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
use time::format_description::well_known::Rfc3339;
use time::{OffsetDateTime, UtcOffset};
use tokio::sync::Semaphore;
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
/// Unpacked size of all the files whose rows are held, over all workspaces; the oldest that waits
/// makes room. A shop's file is a few megabytes, so only very large ones push each other out.
const MAX_HELD: u64 = 1024 * 1024 * 1024;
/// Files unpacked at the same time: one process serves every workspace.
static READING: Semaphore = Semaphore::const_new(2);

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

/// Drop the oldest waiting files until `new` more bytes fit. A finished job holds only its report.
fn make_room(all: &mut HashMap<Uuid, Job>, new: u64) {
    while all.values().map(|j| j.source.unpacked).sum::<u64>() + new > MAX_HELD {
        let oldest = (all.iter())
            .filter(|(_, j)| !matches!(j.state, State::Running) && j.source.unpacked > 0)
            .min_by_key(|(_, j)| j.at)
            .map(|(k, _)| *k);
        let Some(oldest) = oldest else { break };
        all.remove(&oldest);
    }
}

/// Forget a job that has waited `KEEP` since it last changed. `None` once it is gone, else how long
/// to wait before looking again.
fn expire(all: &mut HashMap<Uuid, Job>, token: Uuid, now: Instant) -> Option<Duration> {
    let j = all.get(&token)?;
    let left = match j.state {
        State::Running => KEEP,
        _ => KEEP.saturating_sub(now.saturating_duration_since(j.at)),
    };
    if left.is_zero() {
        all.remove(&token);
        return None;
    }
    Some(left)
}

fn refuse(code: &'static str, why: &str) -> Error {
    Error::unprocessable(code).detail(why.to_string())
}

fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or("").trim()
}

/// One instant, however the file wrote it: Zhmeryar's export gives Tehran time, its database
/// backup the stored value, which is UTC.
fn utc(stamp: &str) -> String {
    let stamp = stamp.trim();
    OffsetDateTime::parse(stamp, &Rfc3339)
        .or_else(|_| OffsetDateTime::parse(&format!("{}Z", stamp.replacen(' ', "T", 1)), &Rfc3339))
        .ok()
        .and_then(|t| t.to_offset(UtcOffset::UTC).replace_nanosecond(0).ok())
        .and_then(|t| t.format(&Rfc3339).ok())
        .unwrap_or_else(|| stamp.to_string())
}

/// `zhmeryar:{company}:{created_at}` with the time in one form; runs stored before kept it as the
/// file wrote it.
fn same_shop(key: &str) -> String {
    match key.splitn(3, ':').collect::<Vec<_>>()[..] {
        [source, id, stamp] => format!("{source}:{id}:{}", utc(stamp)),
        _ => key.to_string(),
    }
}

fn key(s: &Shop<'_>) -> String {
    same_shop(&format!(
        "zhmeryar:{}:{}",
        s.company.id, s.company.created_at
    ))
}

async fn before(ctx: &Ctx, key: &str) -> Result<Option<sotun_store::Record>> {
    // one run for each shop ever taken over: a handful
    let runs = st::list_all(ctx, "setup", "import_run", None, &[]).await?;
    Ok(runs
        .into_iter()
        .find(|r| same_shop(st::str_of(r, "key").unwrap_or("")) == key))
}

/// Parse the file and show what is in it.
async fn read(ctx: &Ctx, i: &Value) -> Result<Value> {
    // a file is usually read in seconds: wait for a turn before sending its owner away
    let _slot = tokio::time::timeout(Duration::from_secs(20), READING.acquire())
        .await
        .ok()
        .and_then(std::result::Result::ok)
        .ok_or_else(|| refuse("import.busy", "other files are being read"))?;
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
    make_room(&mut all, source.unpacked);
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
    drop(all);
    // nobody has to read another file for this one to leave the memory
    tokio::spawn(async move {
        let mut wait = KEEP;
        loop {
            tokio::time::sleep(wait).await;
            // a statement of its own: the lock must be gone before the next sleep
            let next = expire(&mut jobs(), token, Instant::now());
            let Some(next) = next else { break };
            wait = next;
        }
    });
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
            // the rows are only needed again when the owner may still say yes
            if matches!(state, State::Done(_)) {
                j.source = Arc::default();
            }
            j.at = Instant::now();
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
        // a file moves thousands of items and invoices: one hold for them all
        sarbast_posting::sql::hold_all_rows(ctx).await?;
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

/// The people the imports of this company found, for whoever may invite them.
async fn staff(ctx: &Ctx) -> Result<Value> {
    if !ctx.principal.is_tenant_admin() {
        return Err(Error::forbidden("tenant.admin_required"));
    }
    let mut seen = HashSet::new();
    let mut items = Vec::new();
    for run in st::list_all(ctx, "setup", "import_run", None, &[]).await? {
        for p in (run.get("report"))
            .and_then(|r| r["staff"].as_array())
            .into_iter()
            .flatten()
        {
            // one person once, however many shops they worked in
            let id = p["email"].as_str().unwrap_or_else(|| text(p, "name"));
            if seen.insert(id.to_lowercase()) {
                items.push(p.clone());
            }
        }
    }
    Ok(json!({ "items": items }))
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
        sarbast_posting::strict::capability(
            r,
            CapabilityDescriptor::query(
                "sb_import.staff.list",
                "People of the old program",
                closed(&[], &[]),
            )
            .describe("Name, login email and suggested job; no account is made by the import."),
            handler(|ctx: Ctx, _: Value| async move { staff(&ctx).await }),
        );
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_export_and_the_backup_name_one_shop() {
        let backup = same_shop("zhmeryar:1:2026-12-20 09:30:00");
        assert_eq!(backup, "zhmeryar:1:2026-12-20T09:30:00Z");
        assert_eq!(same_shop("zhmeryar:1:2026-12-20T13:00:00+03:30"), backup);
        assert_eq!(same_shop("zhmeryar:1:2026-12-20T09:30:00.000000Z"), backup);
        assert_ne!(same_shop("zhmeryar:2:2026-12-20 09:30:00"), backup);
        assert_eq!(same_shop("zhmeryar:1:"), "zhmeryar:1:");
    }

    fn job(state: State, unpacked: u64, at: Instant) -> Job {
        Job {
            tenant: Some(Uuid::new_v4()),
            at,
            hash: String::new(),
            source: Arc::new(Source {
                unpacked,
                ..Source::default()
            }),
            progress: Arc::default(),
            state,
        }
    }

    #[test]
    fn only_large_files_push_a_waiting_one_out() {
        let now = Instant::now();
        let later = now + Duration::from_secs(1);
        let [done, old, running, new] = [1, 2, 3, 4].map(Uuid::from_u128);
        let mut all = HashMap::from([
            (done, job(State::Done(Value::Null), 0, now)),
            (old, job(State::Ready, 5_000_000, now)),
            (running, job(State::Running, 5_000_000, now)),
            (new, job(State::Differences(Value::Null), 5_000_000, later)),
        ]);
        make_room(&mut all, 5_000_000);
        assert_eq!(all.len(), 4);
        make_room(&mut all, MAX_HELD - 12_000_000);
        assert!(!all.contains_key(&old) && all.contains_key(&new));
        make_room(&mut all, MAX_HELD);
        // what runs cannot be dropped, and a report without rows costs nothing
        assert!(all.len() == 2 && all.contains_key(&done) && all.contains_key(&running));
    }

    #[test]
    fn a_job_is_kept_for_an_hour_after_it_last_changed() {
        let start = Instant::now();
        let token = Uuid::from_u128(1);
        let mut all = HashMap::from([(token, job(State::Running, 1, start))]);
        assert_eq!(expire(&mut all, token, start + KEEP * 2), Some(KEEP));
        let j = all.get_mut(&token).expect("job");
        // the run ended late: its report gets the whole hour
        (j.state, j.at) = (State::Differences(Value::Null), start + KEEP);
        let minute = Duration::from_secs(60);
        assert_eq!(
            expire(&mut all, token, start + KEEP + minute),
            Some(KEEP - minute)
        );
        assert_eq!(expire(&mut all, token, start + KEEP * 2), None);
        assert!(all.is_empty());
    }
}
