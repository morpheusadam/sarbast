//! Pure rules (spike S1): which names are workbooks, quiet windows, retry schedule, echo memory.
use std::collections::{HashSet, VecDeque};
use std::path::{Component, Path};
use std::time::Duration;

/// Quiet window after the last event (spec 4.2).
pub const QUIET_NORMAL_MS: u64 = 2000;
/// Quiet window inside a OneDrive folder or when AutoSave is suspected.
pub const QUIET_ONEDRIVE_MS: u64 = 10_000;
/// Folder name of our own archive; never watched.
pub const ARCHIVE_DIR: &str = "_archive";

/// Why a name is not ingested.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Skip {
    /// Excel owner file `~$name.xlsx` or LibreOffice `.~lock.name.xlsx#`.
    LockFile,
    /// Temp, our own `.sbnew`, or not an `.xlsx` at all.
    NotWorkbook,
    /// `name-<PC>.xlsx` sync-conflict copy: warn, do not ingest.
    ConflictCopy,
}

/// `true` for Excel/LibreOffice lock files (a hint that the workbook is open, never a workbook).
pub fn is_lock_file(name: &str) -> bool {
    name.starts_with("~$") || (name.starts_with(".~lock.") && name.ends_with('#'))
}

/// Workbook name a lock file belongs to (`~$a.xlsx` and `.~lock.a.xlsx#` give `a.xlsx`).
pub fn lock_target(name: &str) -> Option<String> {
    if let Some(rest) = name.strip_prefix("~$") {
        return Some(rest.to_string());
    }
    name.strip_prefix(".~lock.")
        .and_then(|r| r.strip_suffix('#'))
        .map(str::to_string)
}

/// Classify a file name. `Ok(())` means: this is a workbook candidate.
/// `pc` is this computer's name, to recognise OneDrive `name-PC.xlsx` conflict copies.
pub fn classify_name(name: &str, pc: Option<&str>) -> Result<(), Skip> {
    if is_lock_file(name) {
        return Err(Skip::LockFile);
    }
    let lower = name.to_lowercase();
    if !lower.ends_with(".xlsx") || lower.ends_with(".sbnew") || lower.ends_with(".tmp") {
        return Err(Skip::NotWorkbook);
    }
    if let Some(pc) = pc.filter(|p| !p.is_empty()) {
        let suffix = format!("-{}.xlsx", pc.to_lowercase());
        if lower.ends_with(&suffix) && lower.len() > suffix.len() {
            return Err(Skip::ConflictCopy);
        }
    }
    Ok(())
}

/// `true` when any folder of `path` below `root` is our own `_archive`.
pub fn in_archive(root: &Path, path: &Path) -> bool {
    let rel = path.strip_prefix(root).unwrap_or(path);
    rel.components().any(|c| match c {
        Component::Normal(n) => n.to_string_lossy().eq_ignore_ascii_case(ARCHIVE_DIR),
        _ => false,
    })
}

/// `true` when the path runs through a OneDrive folder (`OneDrive`, `OneDrive - Company`).
pub fn in_onedrive(path: &Path) -> bool {
    path.components().any(|c| match c {
        Component::Normal(n) => n.to_string_lossy().to_lowercase().starts_with("onedrive"),
        _ => false,
    })
}

/// Quiet window for an event path.
pub fn quiet_for(path: &Path, autosave_suspected: bool) -> Duration {
    if autosave_suspected || in_onedrive(path) {
        Duration::from_millis(QUIET_ONEDRIVE_MS)
    } else {
        Duration::from_millis(QUIET_NORMAL_MS)
    }
}

/// Retry delays for a sharing violation: `first`, doubling, capped at `cap`, until the sum would
/// pass `give_up`. Spike S1: 100 ms doubling to about 5 s, give up after about 30 s.
pub fn backoff_schedule(first: Duration, cap: Duration, give_up: Duration) -> Vec<Duration> {
    let mut out = Vec::new();
    let mut total = Duration::ZERO;
    let mut next = first;
    while total + next <= give_up && !next.is_zero() {
        out.push(next);
        total += next;
        next = (next * 2).min(cap);
    }
    out
}

/// The default S1 schedule.
pub fn default_backoff() -> Vec<Duration> {
    backoff_schedule(
        Duration::from_millis(100),
        Duration::from_secs(5),
        Duration::from_secs(30),
    )
}

/// `true` for read errors worth retrying (another program holds the file for a moment).
pub fn is_sharing_violation(e: &std::io::Error) -> bool {
    use std::io::ErrorKind::{PermissionDenied, WouldBlock};
    // Win32 ERROR_SHARING_VIOLATION (32) and ERROR_LOCK_VIOLATION (33).
    if cfg!(windows) && matches!(e.raw_os_error(), Some(32 | 33)) {
        return true;
    }
    matches!(e.kind(), PermissionDenied | WouldBlock)
}

/// Bounded memory of file hashes that must not be ingested again: files we wrote ourselves and
/// the last ingested copy (hash echo suppression).
#[derive(Debug, Default)]
pub struct EchoSet {
    order: VecDeque<String>,
    set: HashSet<String>,
    cap: usize,
}

impl EchoSet {
    pub fn new(cap: usize) -> Self {
        Self {
            cap: cap.max(1),
            ..Self::default()
        }
    }
    pub fn remember(&mut self, sha: &str) {
        if self.set.insert(sha.to_string()) {
            self.order.push_back(sha.to_string());
            while self.order.len() > self.cap {
                if let Some(old) = self.order.pop_front() {
                    self.set.remove(&old);
                }
            }
        }
    }
    pub fn contains(&self, sha: &str) -> bool {
        self.set.contains(sha)
    }
    pub fn len(&self) -> usize {
        self.set.len()
    }
    pub fn is_empty(&self) -> bool {
        self.set.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert_eq!(classify_name("Parties.xlsx", None), Ok(()));
        assert_eq!(classify_name("PARTIES.XLSX", None), Ok(()));
        assert_eq!(classify_name("~$Parties.xlsx", None), Err(Skip::LockFile));
        assert_eq!(
            classify_name(".~lock.Parties.xlsx#", None),
            Err(Skip::LockFile)
        );
        assert_eq!(
            classify_name("Parties.xlsx.sbnew", None),
            Err(Skip::NotWorkbook)
        );
        assert_eq!(classify_name("A1B2C3.tmp", None), Err(Skip::NotWorkbook));
        assert_eq!(classify_name("8F3A0000", None), Err(Skip::NotWorkbook));
        assert_eq!(classify_name("a.xlsm", None), Err(Skip::NotWorkbook));
        assert_eq!(
            classify_name("Parties-LAPTOP1.xlsx", Some("laptop1")),
            Err(Skip::ConflictCopy)
        );
        assert_eq!(classify_name("Parties-LAPTOP1.xlsx", Some("OTHER")), Ok(()));
        assert_eq!(classify_name("-LAPTOP1.xlsx", Some("LAPTOP1")), Ok(()));
    }

    #[test]
    fn lock_targets() {
        assert_eq!(
            lock_target("~$Parties.xlsx").as_deref(),
            Some("Parties.xlsx")
        );
        assert_eq!(
            lock_target(".~lock.Parties.xlsx#").as_deref(),
            Some("Parties.xlsx")
        );
        assert_eq!(lock_target("Parties.xlsx"), None);
    }

    #[test]
    fn archive_and_onedrive() {
        let root = Path::new("/data/live");
        assert!(in_archive(root, Path::new("/data/live/_archive/a.xlsx")));
        assert!(in_archive(
            root,
            Path::new("/data/live/sub/_ARCHIVE/a.xlsx")
        ));
        assert!(!in_archive(root, Path::new("/data/live/a.xlsx")));
        // a root that itself is called _archive is not excluded: only folders below it count
        assert!(!in_archive(
            Path::new("/x/_archive"),
            Path::new("/x/_archive/a.xlsx")
        ));
        assert!(in_onedrive(Path::new(
            "C:/Users/a/OneDrive - Acme/Excel/a.xlsx"
        )));
        assert!(!in_onedrive(Path::new("C:/Users/a/Documents/a.xlsx")));
        assert_eq!(
            quiet_for(Path::new("/d/a.xlsx"), false),
            Duration::from_millis(2000)
        );
        assert_eq!(
            quiet_for(Path::new("/d/OneDrive/a.xlsx"), false),
            Duration::from_millis(10_000)
        );
        assert_eq!(
            quiet_for(Path::new("/d/a.xlsx"), true),
            Duration::from_millis(10_000)
        );
    }

    #[test]
    fn backoff() {
        let s = default_backoff();
        assert_eq!(s[0], Duration::from_millis(100));
        assert_eq!(s[1], Duration::from_millis(200));
        assert!(s.iter().all(|d| *d <= Duration::from_secs(5)));
        let total: Duration = s.iter().sum();
        assert!(total <= Duration::from_secs(30) && total > Duration::from_secs(25));
        assert!(
            backoff_schedule(
                Duration::ZERO,
                Duration::from_secs(1),
                Duration::from_secs(5)
            )
            .is_empty()
        );
    }

    #[test]
    fn sharing_errors() {
        use std::io::{Error, ErrorKind};
        assert!(is_sharing_violation(&Error::from(
            ErrorKind::PermissionDenied
        )));
        assert!(!is_sharing_violation(&Error::from(ErrorKind::NotFound)));
    }

    #[test]
    fn echo_is_bounded() {
        let mut e = EchoSet::new(2);
        e.remember("a");
        e.remember("b");
        e.remember("a");
        e.remember("c");
        assert!(!e.contains("a"));
        assert!(e.contains("b") && e.contains("c"));
        assert_eq!(e.len(), 2);
    }
}
