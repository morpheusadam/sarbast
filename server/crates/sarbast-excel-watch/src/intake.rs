//! Stable-copy intake (spec 4.2, spike S1): wait until size and mtime stop changing, read with
//! backoff on sharing violations, copy to the private staging dir, hash, read the `_sb` meta.
//! Nothing is ever parsed in place.
use crate::rules::{default_backoff, is_sharing_violation};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// Payload of the Tauri event `excel-sync://changed` (camelCase on the wire).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedEvent {
    /// Absolute path of the workbook the user saved.
    pub path: String,
    /// Model key from the `_sb` sheet; the file stem when the file has no readable meta.
    pub model: String,
    /// SHA-256 (hex) of the staged copy.
    pub sha256: String,
    pub size: u64,
    /// Modified time of the original, milliseconds since the Unix epoch.
    pub mtime: i64,
    /// Private copy that X3 parses (never the original). Release it with `WatcherService::release_staged`.
    pub staged_path: String,
    /// `_sb.workbook_id` when present.
    pub workbook_id: Option<String>,
    /// `false` when the file is not a readable Sarbast workbook (model came from the file name).
    pub meta_ok: bool,
}

/// Size and mtime of a file: the change signature.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Sig {
    pub mtime_ms: i64,
    pub size: u64,
}

#[derive(Debug, thiserror::Error)]
pub enum IntakeError {
    /// The file vanished (renamed away by an Excel save); a later event or rescan brings it back.
    #[error("file is gone")]
    Gone,
    /// Still changing or locked after the whole backoff: left for the next rescan.
    #[error("file is busy: {0}")]
    Busy(String),
    #[error("file is {0} bytes, over the intake limit")]
    TooLarge(u64),
    #[error("io: {0}")]
    Io(String),
}

#[derive(Debug, Clone)]
pub struct IntakeCfg {
    /// Gap between the two size/mtime polls.
    pub poll: Duration,
    /// Equal polls in a row before the file counts as settled.
    pub stable_polls: u32,
    /// Give up waiting for stability after this long.
    pub max_wait: Duration,
    /// Delays between read attempts on a sharing violation.
    pub backoff: Vec<Duration>,
    /// Never read more than this into memory (the 10 MiB workbook guard is X3's; this is a safety net).
    pub max_bytes: u64,
}

impl Default for IntakeCfg {
    fn default() -> Self {
        Self {
            poll: Duration::from_millis(500),
            stable_polls: 2,
            max_wait: Duration::from_secs(30),
            backoff: default_backoff(),
            max_bytes: 64 * 1024 * 1024,
        }
    }
}

pub fn stat_sig(path: &Path) -> io::Result<Sig> {
    let m = fs::metadata(path)?;
    let mtime_ms = m
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX));
    Ok(Sig {
        mtime_ms,
        size: m.len(),
    })
}

fn map_io(e: &io::Error) -> IntakeError {
    if e.kind() == io::ErrorKind::NotFound {
        IntakeError::Gone
    } else {
        IntakeError::Io(e.to_string())
    }
}

/// Wait until `stable_polls` consecutive polls see the same size and mtime of the TARGET name.
pub fn wait_stable(
    path: &Path,
    cfg: &IntakeCfg,
    sleep: &mut dyn FnMut(Duration),
) -> Result<Sig, IntakeError> {
    let mut prev = stat_sig(path).map_err(|e| map_io(&e))?;
    let mut equal = 0;
    let mut waited = Duration::ZERO;
    while waited <= cfg.max_wait {
        sleep(cfg.poll);
        waited += cfg.poll;
        let cur = stat_sig(path).map_err(|e| map_io(&e))?;
        if cur == prev {
            equal += 1;
            if equal >= cfg.stable_polls {
                return Ok(cur);
            }
        } else {
            equal = 0;
            prev = cur;
        }
    }
    Err(IntakeError::Busy("size or mtime keeps changing".into()))
}

/// Read the whole file, retrying on sharing violations with the backoff schedule.
pub fn read_with_retry(
    path: &Path,
    cfg: &IntakeCfg,
    sleep: &mut dyn FnMut(Duration),
) -> Result<Vec<u8>, IntakeError> {
    let mut delays = cfg.backoff.iter();
    loop {
        let attempt = fs::metadata(path).and_then(|m| {
            if m.len() > cfg.max_bytes {
                Err(io::Error::new(io::ErrorKind::InvalidData, "too large"))
            } else {
                fs::read(path)
            }
        });
        match attempt {
            Ok(b) => return Ok(b),
            Err(e) if e.kind() == io::ErrorKind::InvalidData => {
                let n = fs::metadata(path).map_or(0, |m| m.len());
                return Err(IntakeError::TooLarge(n));
            }
            Err(e) if is_sharing_violation(&e) => match delays.next() {
                Some(d) => sleep(*d),
                None => return Err(IntakeError::Busy(e.to_string())),
            },
            Err(e) => return Err(map_io(&e)),
        }
    }
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Model key and workbook id from the `_sb` sheet; falls back to the file stem.
pub fn read_meta(bytes: &[u8], path: &Path) -> (String, Option<String>, bool) {
    let stem = path
        .file_stem()
        .map_or_else(String::new, |s| s.to_string_lossy().into_owned());
    match sarbast_xlsx::read_workbook(bytes) {
        Ok(wb) => {
            let model = wb
                .meta
                .get("model")
                .filter(|m| !m.is_empty())
                .cloned()
                .unwrap_or(stem);
            (model, wb.meta.get("workbook_id").cloned(), true)
        }
        Err(_) => (stem, None, false),
    }
}

/// Settle, copy and describe one workbook. The original is only read, never written or parsed.
pub fn stage(
    path: &Path,
    staging_dir: &Path,
    cfg: &IntakeCfg,
    sleep: &mut dyn FnMut(Duration),
) -> Result<ChangedEvent, IntakeError> {
    // A save can land between the stability check and the read: compare again, a few times.
    for _ in 0..3 {
        let before = wait_stable(path, cfg, sleep)?;
        let bytes = read_with_retry(path, cfg, sleep)?;
        let after = stat_sig(path).map_err(|e| map_io(&e))?;
        if before != after || after.size != bytes.len() as u64 {
            continue;
        }
        let sha = sha256_hex(&bytes);
        let (model, workbook_id, meta_ok) = read_meta(&bytes, path);
        fs::create_dir_all(staging_dir).map_err(|e| IntakeError::Io(e.to_string()))?;
        let name = path.file_name().map_or_else(
            || "workbook.xlsx".into(),
            |n| n.to_string_lossy().into_owned(),
        );
        let staged: PathBuf = staging_dir.join(format!("{}-{name}", &sha[..12]));
        fs::write(&staged, &bytes).map_err(|e| IntakeError::Io(e.to_string()))?;
        return Ok(ChangedEvent {
            path: path.to_string_lossy().into_owned(),
            model,
            sha256: sha,
            size: after.size,
            mtime: after.mtime_ms,
            staged_path: staged.to_string_lossy().into_owned(),
            workbook_id,
            meta_ok,
        });
    }
    Err(IntakeError::Busy("file changed while copying".into()))
}

/// Delete staged copies older than `max_age` (run at start; copies live only until X3 is done).
pub fn purge_staging(dir: &Path, max_age: Duration) -> usize {
    let Ok(rd) = fs::read_dir(dir) else { return 0 };
    let now = SystemTime::now();
    let mut n = 0;
    for e in rd.flatten() {
        let old = e
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| now.duration_since(t).ok())
            .is_some_and(|age| age >= max_age);
        if old && fs::remove_file(e.path()).is_ok() {
            n += 1;
        }
    }
    n
}

#[cfg(test)]
mod tests {
    use super::*;
    use sarbast_xlsx::{
        Cell, ColumnKind, ColumnSpec, Protection, RowIn, WorkbookSpec, write_workbook,
    };
    use std::cell::RefCell;
    use std::collections::BTreeMap;

    fn quick() -> IntakeCfg {
        IntakeCfg {
            poll: Duration::from_millis(1),
            max_wait: Duration::from_millis(50),
            backoff: vec![Duration::from_millis(1); 3],
            ..IntakeCfg::default()
        }
    }

    pub(crate) fn workbook_bytes(model: &str) -> Vec<u8> {
        let mut meta = BTreeMap::new();
        meta.insert("workbook_id".to_string(), "wb-1".to_string());
        let spec = WorkbookSpec {
            model: model.into(),
            table_name: format!("T_{model}"),
            columns: vec![ColumnSpec::new("name", "Name", ColumnKind::Text, true)],
            meta,
            rtl: false,
            protection: Protection::None,
        };
        let rows = vec![RowIn {
            id: "0190aaaa-0000-7000-8000-000000000001".into(),
            ver: 1,
            cells: vec![Cell::Text("Ali".into())],
            locked: false,
        }];
        write_workbook(&spec, &rows).unwrap()
    }

    #[test]
    fn stages_a_real_workbook_with_its_model() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("party-list.xlsx");
        let bytes = workbook_bytes("party");
        fs::write(&src, &bytes).unwrap();
        let ev = stage(&src, &d.path().join("stage"), &quick(), &mut |_| {}).unwrap();
        assert_eq!(ev.model, "party");
        assert_eq!(ev.workbook_id.as_deref(), Some("wb-1"));
        assert!(ev.meta_ok);
        assert_eq!(ev.sha256, sha256_hex(&bytes));
        assert_eq!(ev.size, bytes.len() as u64);
        assert_eq!(fs::read(&ev.staged_path).unwrap(), bytes);
        assert_ne!(ev.staged_path, ev.path);
    }

    #[test]
    fn unreadable_meta_falls_back_to_file_stem() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("Items.xlsx");
        fs::write(&src, b"not a zip").unwrap();
        let ev = stage(&src, &d.path().join("s"), &quick(), &mut |_| {}).unwrap();
        assert_eq!(ev.model, "Items");
        assert!(!ev.meta_ok);
    }

    #[test]
    fn missing_file_is_gone() {
        let d = tempfile::tempdir().unwrap();
        let r = stage(
            &d.path().join("x.xlsx"),
            &d.path().join("s"),
            &quick(),
            &mut |_| {},
        );
        assert!(matches!(r, Err(IntakeError::Gone)));
    }

    #[test]
    fn a_file_that_keeps_growing_is_busy() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("a.xlsx");
        fs::write(&src, b"1").unwrap();
        let n = RefCell::new(1usize);
        let r = wait_stable(&src, &quick(), &mut |_| {
            let mut n = n.borrow_mut();
            *n += 1;
            fs::write(&src, vec![0u8; *n]).unwrap();
        });
        assert!(matches!(r, Err(IntakeError::Busy(_))));
    }

    #[test]
    fn settles_after_the_writer_stops() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("a.xlsx");
        fs::write(&src, b"1").unwrap();
        let polls = RefCell::new(0usize);
        let sig = wait_stable(&src, &quick(), &mut |_| {
            let mut p = polls.borrow_mut();
            *p += 1;
            if *p <= 2 {
                fs::write(&src, vec![0u8; *p + 1]).unwrap();
            }
        })
        .unwrap();
        assert_eq!(sig.size, 3);
        assert!(*polls.borrow() >= 4);
    }

    #[test]
    fn oversize_is_refused() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("a.xlsx");
        fs::write(&src, vec![0u8; 100]).unwrap();
        let cfg = IntakeCfg {
            max_bytes: 10,
            ..quick()
        };
        assert!(matches!(
            read_with_retry(&src, &cfg, &mut |_| {}),
            Err(IntakeError::TooLarge(100))
        ));
    }

    #[test]
    fn purge_removes_only_old_copies() {
        let d = tempfile::tempdir().unwrap();
        fs::write(d.path().join("a"), b"x").unwrap();
        assert_eq!(purge_staging(d.path(), Duration::from_secs(3600)), 0);
        assert_eq!(purge_staging(d.path(), Duration::ZERO), 1);
    }
}
