//! Who made, downloaded or restored a backup, and the second folder of the Windows program. Both
//! are files beside the backups, not records: a restore replaces the records and must not replace
//! the history of the backups themselves.

use std::io::Write as _;
use std::path::{Path, PathBuf};

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::{Error, Result};

use crate::util;

/// Set by the desktop program: only then may a folder of the computer be chosen. On a hosted
/// server a typed path would be a way to write anywhere on it.
const DESKTOP: &str = "SARBAST_DESKTOP";

fn failed(e: std::io::Error) -> Error {
    Error::internal().detail(e.to_string())
}

/// `<data>/backups/<tenant>.<what>`, next to the workspace's backup folder.
fn beside(ctx: &Ctx, what: &str) -> Result<PathBuf> {
    let tenant = ctx.principal.tenant_id.ok_or_else(|| {
        Error::bad_request("tenant.required").detail("this call needs an active workspace")
    })?;
    let dir = ctx
        .resource::<sotun_core::Config>()?
        .data_dir
        .join("backups");
    std::fs::create_dir_all(&dir).map_err(failed)?;
    Ok(dir.join(format!("{tenant}.{what}")))
}

/// Adds one line; a history that cannot be written never stops the backup itself.
pub fn record(ctx: &Ctx, action: &str, file: &str) {
    let line = json!({
        "at": time::OffsetDateTime::now_utc()
            .format(&time::format_description::well_known::Rfc3339)
            .unwrap_or_default(),
        "action": action,
        "file": file,
        // the hourly job runs as the system
        "user": if action == "automatic" { None } else { ctx.principal.user_id },
    });
    let written = beside(ctx, "history.jsonl").and_then(|path| {
        std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .and_then(|mut f| writeln!(f, "{line}"))
            .map_err(failed)
    });
    if let Err(e) = written {
        tracing::warn!("backup history not written: {e}");
    }
}

/// `sb_setup.backup.history` -> the newest 50 lines, with the name of who did it.
pub async fn history(ctx: &Ctx, _input: &Value) -> Result<Value> {
    let text = match std::fs::read_to_string(beside(ctx, "history.jsonl")?) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(failed(e)),
    };
    let members = util::members(ctx).await;
    let rows: Vec<Value> = text
        .lines()
        .rev()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .take(50)
        .map(|r| {
            let who = r["user"]
                .as_str()
                .and_then(|id| members.iter().find(|m| m.user_id.to_string() == id))
                .map(|m| m.name().to_string())
                .unwrap_or_default();
            json!({ "at": r["at"], "action": r["action"], "file": r["file"], "who": who })
        })
        .collect();
    Ok(json!({ "rows": rows }))
}

fn desktop() -> bool {
    std::env::var(DESKTOP).is_ok_and(|v| v == "1")
}

fn read(path: &Path) -> String {
    std::fs::read_to_string(path).unwrap_or_default()
}

/// Copies a fresh backup into the second folder, if one is set. A missing USB stick is noted for
/// the screen; the backup on the computer is already written.
pub fn mirror(ctx: &Ctx, name: &str, content: &str) {
    if !desktop() {
        return;
    }
    let (Ok(set), Ok(problem)) = (beside(ctx, "mirror"), beside(ctx, "mirror-error")) else {
        return;
    };
    let folder = read(&set);
    if folder.is_empty() {
        return;
    }
    let folder = Path::new(&folder);
    // never create the folder: an unplugged stick must not become a folder on the disk
    let result = if folder.is_dir() {
        sotun_backup::keep::write(folder, name, content).map_err(|e| e.to_string())
    } else {
        Err("the folder is not there".to_string())
    };
    let note = result.err().unwrap_or_default();
    if let Err(e) = std::fs::write(problem, note) {
        tracing::warn!("backup second folder state not written: {e}");
    }
}

/// `sb_setup.backup.mirror` `{folder?}`: reads, or with `folder` sets (empty clears), the second
/// folder automatic and on-demand backups are copied to.
pub async fn set_mirror(ctx: &Ctx, input: &Value) -> Result<Value> {
    let set = beside(ctx, "mirror")?;
    let problem = beside(ctx, "mirror-error")?;
    if let Some(folder) = input["folder"].as_str() {
        if !desktop() {
            return Err(Error::bad_request("backup.mirror_desktop")
                .detail("a second folder is only for the program on your own computer"));
        }
        let folder = folder.trim();
        if !folder.is_empty() && !(Path::new(folder).is_absolute() && Path::new(folder).is_dir()) {
            return Err(Error::bad_request("backup.mirror_folder")
                .detail("this folder is not there on this computer"));
        }
        std::fs::write(&set, folder).map_err(failed)?;
        std::fs::write(&problem, "").map_err(failed)?;
    }
    Ok(json!({ "available": desktop(), "folder": read(&set), "error": read(&problem) }))
}
