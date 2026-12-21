//! Folder scan engine: finds workbooks whose (mtime, size) changed, stages them, drops echoes.
//! Used for both event-driven scans (after the quiet window) and the periodic rescan, so a
//! dropped event can never lose a save (spike S1: `ReadDirectoryChangesW` can overflow).
use crate::intake::{ChangedEvent, IntakeCfg, IntakeError, Sig, stage, stat_sig};
use crate::rules::{EchoSet, Skip, classify_name, in_archive};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const MAX_DEPTH: usize = 8;

#[derive(Debug)]
pub enum Outcome {
    /// New file version, staged: emit the event and call the X3 hook.
    Staged(ChangedEvent),
    /// Same bytes as the last ingested copy or as a file we wrote ourselves: nothing to do.
    Echo(String),
    /// Vanished mid-save; a later event or rescan brings it back.
    Gone(String),
    /// Locked or still changing after the whole backoff: retried at the next rescan.
    Retry(String, String),
    /// OneDrive `name-PC.xlsx` conflict copy: warn, never ingest.
    Conflict(String),
    /// Could not be read for a lasting reason (too large, io).
    Failed(String, String),
}

pub struct Engine {
    pub root: PathBuf,
    pub staging: PathBuf,
    pub cfg: IntakeCfg,
    /// This computer's name, to recognise conflict copies.
    pub pc: Option<String>,
    seen: HashMap<PathBuf, Sig>,
    last_sha: HashMap<PathBuf, String>,
    echo: Arc<Mutex<EchoSet>>,
}

impl Engine {
    pub fn new(
        root: PathBuf,
        staging: PathBuf,
        cfg: IntakeCfg,
        pc: Option<String>,
        echo: Arc<Mutex<EchoSet>>,
    ) -> Self {
        Self {
            root,
            staging,
            cfg,
            pc,
            seen: HashMap::new(),
            last_sha: HashMap::new(),
            echo,
        }
    }

    /// Workbook candidates under the root (recursive, `_archive` and lock/temp names skipped),
    /// plus the conflict copies found.
    pub fn list(&self) -> (Vec<PathBuf>, Vec<PathBuf>) {
        let mut files = Vec::new();
        let mut conflicts = Vec::new();
        walk(
            &self.root,
            &self.root,
            0,
            self.pc.as_deref(),
            &mut files,
            &mut conflicts,
        );
        files.sort();
        (files, conflicts)
    }

    /// One pass: stage every workbook whose signature differs from the last pass.
    pub fn scan(
        &mut self,
        sleep: &mut dyn FnMut(Duration),
        stop: &dyn Fn() -> bool,
    ) -> Vec<Outcome> {
        let (files, conflicts) = self.list();
        let mut out: Vec<Outcome> = conflicts
            .into_iter()
            .map(|p| Outcome::Conflict(p.to_string_lossy().into_owned()))
            .collect();
        self.seen.retain(|p, _| files.contains(p));
        for path in files {
            if stop() {
                break;
            }
            let Ok(sig) = stat_sig(&path) else { continue };
            if self.seen.get(&path) == Some(&sig) {
                continue;
            }
            let shown = path.to_string_lossy().into_owned();
            match stage(&path, &self.staging, &self.cfg, sleep) {
                Ok(ev) => {
                    self.seen.insert(path.clone(), sig);
                    let echo = self.echo.lock().is_ok_and(|e| e.contains(&ev.sha256))
                        || self.last_sha.get(&path) == Some(&ev.sha256);
                    if echo {
                        let _ = fs::remove_file(&ev.staged_path);
                        out.push(Outcome::Echo(shown));
                    } else {
                        self.last_sha.insert(path, ev.sha256.clone());
                        out.push(Outcome::Staged(ev));
                    }
                }
                Err(IntakeError::Gone) => out.push(Outcome::Gone(shown)),
                Err(IntakeError::Busy(why)) => out.push(Outcome::Retry(shown, why)),
                Err(e) => {
                    self.seen.insert(path, sig);
                    out.push(Outcome::Failed(shown, e.to_string()));
                }
            }
        }
        out
    }
}

fn walk(
    root: &Path,
    dir: &Path,
    depth: usize,
    pc: Option<&str>,
    files: &mut Vec<PathBuf>,
    conflicts: &mut Vec<PathBuf>,
) {
    if depth > MAX_DEPTH {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let path = e.path();
        if in_archive(root, &path) {
            continue;
        }
        let Ok(ft) = e.file_type() else { continue };
        if ft.is_dir() {
            walk(root, &path, depth + 1, pc, files, conflicts);
        } else if ft.is_file() {
            match classify_name(&e.file_name().to_string_lossy(), pc) {
                Ok(()) => files.push(path),
                Err(Skip::ConflictCopy) => conflicts.push(path),
                Err(_) => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::intake::sha256_hex;

    fn setup(pc: Option<&str>) -> (tempfile::TempDir, Engine, Arc<Mutex<EchoSet>>) {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("live");
        fs::create_dir_all(&root).unwrap();
        let echo = Arc::new(Mutex::new(EchoSet::new(16)));
        let cfg = IntakeCfg {
            poll: Duration::from_millis(1),
            max_wait: Duration::from_millis(50),
            backoff: vec![Duration::from_millis(1); 2],
            ..IntakeCfg::default()
        };
        let e = Engine::new(
            root,
            d.path().join("stage"),
            cfg,
            pc.map(Into::into),
            echo.clone(),
        );
        (d, e, echo)
    }

    fn scan(e: &mut Engine) -> Vec<Outcome> {
        e.scan(&mut |_| {}, &|| false)
    }

    #[test]
    fn ignores_lock_temp_archive_and_conflict_names() {
        let (_d, mut e, _) = setup(Some("PC1"));
        let r = e.root.clone();
        fs::write(r.join("~$a.xlsx"), b"lock").unwrap();
        fs::write(r.join(".~lock.a.xlsx#"), b"lock").unwrap();
        fs::write(r.join("A1B2"), b"temp").unwrap();
        fs::write(r.join("a.xlsx.sbnew"), b"x").unwrap();
        fs::write(r.join("a-PC1.xlsx"), b"conflict").unwrap();
        fs::create_dir_all(r.join("_archive")).unwrap();
        fs::write(r.join("_archive").join("old.xlsx"), b"old").unwrap();
        fs::write(r.join("real.xlsx"), b"real").unwrap();
        let out = scan(&mut e);
        let staged: Vec<_> = out
            .iter()
            .filter(|o| matches!(o, Outcome::Staged(_)))
            .collect();
        assert_eq!(staged.len(), 1);
        assert_eq!(
            out.iter()
                .filter(|o| matches!(o, Outcome::Conflict(_)))
                .count(),
            1
        );
        assert_eq!(out.len(), 2);
    }

    #[test]
    fn unchanged_files_are_not_staged_again_and_a_save_is() {
        let (_d, mut e, _) = setup(None);
        let f = e.root.join("a.xlsx");
        fs::write(&f, b"v1").unwrap();
        assert_eq!(scan(&mut e).len(), 1);
        assert!(scan(&mut e).is_empty(), "same signature: skipped");
        fs::write(&f, b"version two").unwrap();
        let out = scan(&mut e);
        assert!(matches!(out.as_slice(), [Outcome::Staged(ev)] if ev.size == 11));
    }

    #[test]
    fn same_bytes_saved_again_is_an_echo() {
        let (_d, mut e, _) = setup(None);
        let f = e.root.join("a.xlsx");
        fs::write(&f, b"same").unwrap();
        assert!(matches!(scan(&mut e).as_slice(), [Outcome::Staged(_)]));
        // touch with a different mtime but equal bytes (a no-op save): size equal, mtime moves
        std::thread::sleep(Duration::from_millis(20));
        fs::write(&f, b"same").unwrap();
        let out = scan(&mut e);
        assert!(matches!(out.as_slice(), [Outcome::Echo(_)]) || out.is_empty());
    }

    #[test]
    fn a_file_we_wrote_is_suppressed_by_hash() {
        let (_d, mut e, echo) = setup(None);
        let bytes = b"written by the app".to_vec();
        echo.lock().unwrap().remember(&sha256_hex(&bytes));
        fs::write(e.root.join("a.xlsx"), &bytes).unwrap();
        let out = scan(&mut e);
        assert!(matches!(out.as_slice(), [Outcome::Echo(_)]));
        // staged copy of an echo is removed
        let left = fs::read_dir(&e.staging).map_or(0, Iterator::count);
        assert_eq!(left, 0);
    }

    #[test]
    fn subfolders_are_watched_and_stop_is_honoured() {
        let (_d, mut e, _) = setup(None);
        fs::create_dir_all(e.root.join("sub")).unwrap();
        fs::write(e.root.join("sub").join("b.xlsx"), b"b").unwrap();
        fs::write(e.root.join("a.xlsx"), b"a").unwrap();
        assert_eq!(scan(&mut e).len(), 2);
        let f = e.root.join("c.xlsx");
        fs::write(&f, b"c").unwrap();
        assert!(e.scan(&mut |_| {}, &|| true).is_empty());
    }

    #[test]
    fn deleted_files_are_forgotten_so_a_return_is_staged() {
        let (_d, mut e, _) = setup(None);
        let f = e.root.join("a.xlsx");
        fs::write(&f, b"v1").unwrap();
        assert_eq!(scan(&mut e).len(), 1);
        fs::remove_file(&f).unwrap();
        assert!(scan(&mut e).is_empty());
        fs::write(&f, b"v2!").unwrap();
        assert!(matches!(scan(&mut e).as_slice(), [Outcome::Staged(_)]));
    }
}
