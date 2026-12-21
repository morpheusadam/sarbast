//! The watcher service: one background thread per watched folder. Events only mark the folder
//! dirty; after the quiet window (and every rescan interval) the folder is scanned by the
//! [`Engine`], so the TARGET file is always stat-ed, never the temp name in the event.
use crate::debounce::Debouncer;
use crate::engine::{Engine, Outcome};
use crate::hook::StagedWorkbookHook;
use crate::intake::{ChangedEvent, IntakeCfg, purge_staging};
use crate::rules::{EchoSet, in_archive, quiet_for};
use crate::settings::WatchSettings;
use notify::{RecursiveMode, Watcher};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{RecvTimeoutError, channel};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Name of the Tauri event emitted when a workbook has settled and been staged.
pub const EVENT_CHANGED: &str = "excel-sync://changed";
/// Name of the Tauri event emitted when the watcher status changes.
pub const EVENT_STATUS: &str = "excel-sync://status";

/// Where events go. The Tauri shell implements this with `app.emit(EVENT_CHANGED, ev)`.
pub trait EventSink: Send + Sync {
    fn emit_changed(&self, ev: &ChangedEvent);
    fn emit_status(&self, status: &WatchStatus);
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum WatchState {
    /// No folder chosen.
    Stopped,
    Watching,
    /// A folder is set but watching is switched off.
    Paused,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LastChange {
    pub path: String,
    pub model: String,
    /// When the change was detected, milliseconds since the Unix epoch.
    pub at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchStatus {
    pub state: WatchState,
    pub folder: Option<String>,
    pub last_change: Option<LastChange>,
    pub error: Option<String>,
    /// Conflict copies seen (not ingested).
    pub warnings: Vec<String>,
    /// Files that were locked or changing and wait for the next rescan.
    pub pending_retry: usize,
}

#[derive(Debug, Clone)]
pub struct ServiceCfg {
    pub intake: IntakeCfg,
    /// Full-folder rescan (spike S1: mandatory, events can be dropped).
    pub rescan: Duration,
    /// Worker wake-up granularity (also the stop latency).
    pub tick: Duration,
    /// This computer's name, to recognise `name-PC.xlsx` conflict copies.
    pub pc: Option<String>,
    /// Force the long quiet window (AutoSave suspected).
    pub autosave_suspected: bool,
    /// Staged copies older than this are deleted at start.
    pub staging_max_age: Duration,
}

impl Default for ServiceCfg {
    fn default() -> Self {
        Self {
            intake: IntakeCfg::default(),
            rescan: Duration::from_secs(60),
            tick: Duration::from_millis(250),
            pc: std::env::var("COMPUTERNAME")
                .or_else(|_| std::env::var("HOSTNAME"))
                .ok(),
            autosave_suspected: false,
            staging_max_age: Duration::from_secs(24 * 3600),
        }
    }
}

struct Worker {
    stop: Arc<AtomicBool>,
    handle: JoinHandle<()>,
}

struct Inner {
    settings_path: PathBuf,
    staging_dir: PathBuf,
    sink: Arc<dyn EventSink>,
    hook: Arc<dyn StagedWorkbookHook>,
    cfg: ServiceCfg,
    echo: Arc<Mutex<EchoSet>>,
    status: Mutex<WatchStatus>,
    settings: Mutex<WatchSettings>,
    worker: Mutex<Option<Worker>>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

impl Inner {
    fn update_status(&self, f: impl FnOnce(&mut WatchStatus)) {
        let snapshot = {
            let mut s = lock(&self.status);
            let before = s.clone();
            f(&mut s);
            (*s != before).then(|| s.clone())
        };
        if let Some(s) = snapshot {
            self.sink.emit_status(&s);
        }
    }
}

/// Handle to the watcher; cheap to clone. Commands: `start`, `stop`, `status`, `set_folder`.
#[derive(Clone)]
pub struct WatcherService {
    inner: Arc<Inner>,
}

impl WatcherService {
    /// Loads the persisted settings. Call [`WatcherService::resume`] once at app start.
    pub fn new(
        settings_path: PathBuf,
        staging_dir: PathBuf,
        sink: Arc<dyn EventSink>,
        hook: Arc<dyn StagedWorkbookHook>,
        cfg: ServiceCfg,
    ) -> Self {
        let settings = WatchSettings::load(&settings_path);
        let status = WatchStatus {
            state: match (&settings.folder, settings.enabled) {
                (None, _) => WatchState::Stopped,
                (Some(_), _) => WatchState::Paused,
            },
            folder: settings.folder.clone(),
            last_change: None,
            error: None,
            warnings: Vec::new(),
            pending_retry: 0,
        };
        Self {
            inner: Arc::new(Inner {
                settings_path,
                staging_dir,
                sink,
                hook,
                cfg,
                echo: Arc::new(Mutex::new(EchoSet::new(512))),
                status: Mutex::new(status),
                settings: Mutex::new(settings),
                worker: Mutex::new(None),
            }),
        }
    }

    /// App start: purge old staged copies and resume watching when it was switched on.
    pub fn resume(&self) {
        purge_staging(&self.inner.staging_dir, self.inner.cfg.staging_max_age);
        let enabled = lock(&self.inner.settings).enabled;
        if enabled {
            let _ = self.start();
        }
    }

    pub fn status(&self) -> WatchStatus {
        lock(&self.inner.status).clone()
    }

    /// Choose the Live Excel Folder (persisted). `None` clears it. Restarts a running watcher.
    pub fn set_folder(&self, folder: Option<String>) -> Result<WatchStatus, String> {
        if let Some(f) = folder.as_ref().filter(|f| !Path::new(f).is_dir()) {
            return Err(format!("not a folder: {f}"));
        }
        let was_running = self.stop_worker();
        {
            let mut s = lock(&self.inner.settings);
            s.folder = folder.clone();
            if folder.is_none() {
                s.enabled = false;
            }
            s.save(&self.inner.settings_path)
                .map_err(|e| e.to_string())?;
        }
        let enabled = lock(&self.inner.settings).enabled;
        self.inner.update_status(|st| {
            st.folder = folder.clone();
            st.error = None;
            st.last_change = None;
            st.warnings.clear();
            st.pending_retry = 0;
            st.state = if folder.is_some() {
                WatchState::Paused
            } else {
                WatchState::Stopped
            };
        });
        if folder.is_some() && (was_running || enabled) {
            return self.start();
        }
        Ok(self.status())
    }

    /// Start (or restart) watching the chosen folder; persisted as "on".
    pub fn start(&self) -> Result<WatchStatus, String> {
        let folder = lock(&self.inner.settings)
            .folder
            .clone()
            .ok_or_else(|| "no Live Excel Folder chosen".to_string())?;
        self.stop_worker();
        {
            let mut s = lock(&self.inner.settings);
            s.enabled = true;
            s.save(&self.inner.settings_path)
                .map_err(|e| e.to_string())?;
        }
        let stop = Arc::new(AtomicBool::new(false));
        let inner = self.inner.clone();
        let flag = stop.clone();
        self.inner.update_status(|st| {
            st.state = WatchState::Watching;
            st.error = None;
        });
        let handle = thread::Builder::new()
            .name("excel-watch".into())
            .spawn(move || run(&inner, &PathBuf::from(folder), &flag))
            .map_err(|e| e.to_string())?;
        *lock(&self.inner.worker) = Some(Worker { stop, handle });
        Ok(self.status())
    }

    /// Pause watching (persisted as "off"); the folder stays chosen.
    pub fn stop(&self) -> Result<WatchStatus, String> {
        self.stop_worker();
        {
            let mut s = lock(&self.inner.settings);
            s.enabled = false;
            s.save(&self.inner.settings_path)
                .map_err(|e| e.to_string())?;
        }
        self.inner.update_status(|st| {
            st.state = if st.folder.is_some() {
                WatchState::Paused
            } else {
                WatchState::Stopped
            };
            st.error = None;
        });
        Ok(self.status())
    }

    /// Echo suppression: call with the sha256 of every workbook the app writes itself, BEFORE
    /// the file lands in the folder, so the save is not ingested again.
    pub fn mark_written(&self, sha256: &str) {
        lock(&self.inner.echo).remember(sha256);
    }

    /// Read a staged copy for ingest. Only files inside the staging dir are read.
    pub fn read_staged(&self, staged_path: &str) -> Option<Vec<u8>> {
        let p = Path::new(staged_path);
        if p.parent() != Some(self.inner.staging_dir.as_path()) {
            return None;
        }
        std::fs::read(p).ok()
    }
    /// Delete a staged copy when X3 is done with it. Only files inside the staging dir are touched.
    pub fn release_staged(&self, staged_path: &str) -> bool {
        let p = Path::new(staged_path);
        p.parent() == Some(self.inner.staging_dir.as_path()) && std::fs::remove_file(p).is_ok()
    }

    fn stop_worker(&self) -> bool {
        let w = lock(&self.inner.worker).take();
        w.is_some_and(|w| {
            w.stop.store(true, Ordering::SeqCst);
            let _ = w.handle.join();
            true
        })
    }
}

fn run(inner: &Inner, folder: &Path, stop: &AtomicBool) {
    let (tx, rx) = channel();
    let fail = |msg: String| {
        tracing::warn!("excel watcher: {msg}");
        inner.update_status(|st| {
            st.state = WatchState::Error;
            st.error = Some(msg);
        });
    };
    let mut watcher = match notify::recommended_watcher(move |r| {
        let _ = tx.send(r);
    }) {
        Ok(w) => w,
        Err(e) => return fail(e.to_string()),
    };
    if let Err(e) = watcher.watch(folder, RecursiveMode::Recursive) {
        return fail(e.to_string());
    }
    let mut engine = Engine::new(
        folder.to_path_buf(),
        inner.staging_dir.clone(),
        inner.cfg.intake.clone(),
        inner.cfg.pc.clone(),
        inner.echo.clone(),
    );
    let mut deb: Debouncer<()> = Debouncer::new();
    let mut next_rescan = Instant::now(); // app start: rescan at once
    let mut scan_now = false;
    while !stop.load(Ordering::SeqCst) {
        let now = Instant::now();
        let wake = deb
            .next_deadline()
            .into_iter()
            .chain([next_rescan])
            .min()
            .unwrap_or(next_rescan);
        let wait = wake.saturating_duration_since(now).min(inner.cfg.tick);
        match rx.recv_timeout(wait) {
            Ok(Ok(ev)) => {
                if !ev.kind.is_access() {
                    for p in &ev.paths {
                        let name = p
                            .file_name()
                            .map(|n| n.to_string_lossy().to_lowercase())
                            .unwrap_or_default();
                        if in_archive(folder, p) || name.ends_with(".sbnew") {
                            continue;
                        }
                        deb.touch(
                            (),
                            Instant::now(),
                            quiet_for(p, inner.cfg.autosave_suspected),
                        );
                    }
                }
            }
            // Overflow or watcher error: events may be lost, so rescan right away.
            Ok(Err(_)) => scan_now = true,
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
        let now = Instant::now();
        if scan_now || !deb.take_due(now).is_empty() || now >= next_rescan {
            scan_now = false;
            next_rescan = Instant::now() + inner.cfg.rescan;
            let outcomes = engine.scan(&mut thread::sleep, &|| stop.load(Ordering::SeqCst));
            apply(inner, outcomes);
        }
    }
}

fn apply(inner: &Inner, outcomes: Vec<Outcome>) {
    let mut warnings = Vec::new();
    let mut retry = 0usize;
    for o in outcomes {
        match o {
            Outcome::Staged(ev) => {
                inner.update_status(|st| {
                    st.last_change = Some(LastChange {
                        path: ev.path.clone(),
                        model: ev.model.clone(),
                        at_ms: now_ms(),
                    });
                });
                inner.sink.emit_changed(&ev);
                // X3 hook point (see `hook`): the staged copy is ready to ingest.
                inner.hook.on_staged_workbook(&ev);
            }
            Outcome::Conflict(p) => warnings.push(p),
            Outcome::Retry(p, why) => {
                tracing::info!("excel watcher: {p} not ready ({why}), retry at next rescan");
                retry += 1;
            }
            Outcome::Failed(p, why) => tracing::warn!("excel watcher: {p}: {why}"),
            Outcome::Echo(_) | Outcome::Gone(_) => {}
        }
    }
    warnings.truncate(20);
    inner.update_status(|st| {
        st.warnings = warnings;
        st.pending_retry = retry;
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hook::{HookOutcome, NoopHook};
    use std::fs;

    #[derive(Default)]
    struct Rec {
        changed: Mutex<Vec<ChangedEvent>>,
        statuses: Mutex<Vec<WatchStatus>>,
    }
    impl EventSink for Rec {
        fn emit_changed(&self, ev: &ChangedEvent) {
            lock(&self.changed).push(ev.clone());
        }
        fn emit_status(&self, s: &WatchStatus) {
            lock(&self.statuses).push(s.clone());
        }
    }
    struct CountHook(Mutex<usize>);
    impl StagedWorkbookHook for CountHook {
        fn on_staged_workbook(&self, _ev: &ChangedEvent) -> HookOutcome {
            *lock(&self.0) += 1;
            HookOutcome::Handled
        }
    }

    fn fast_cfg() -> ServiceCfg {
        ServiceCfg {
            intake: IntakeCfg {
                poll: Duration::from_millis(5),
                max_wait: Duration::from_millis(500),
                backoff: vec![Duration::from_millis(5); 4],
                ..IntakeCfg::default()
            },
            rescan: Duration::from_millis(150),
            tick: Duration::from_millis(20),
            pc: None,
            autosave_suspected: false,
            staging_max_age: Duration::from_secs(60),
        }
    }

    fn wait_for(mut f: impl FnMut() -> bool) -> bool {
        for _ in 0..200 {
            if f() {
                return true;
            }
            thread::sleep(Duration::from_millis(25));
        }
        false
    }

    fn make(d: &Path, hook: Arc<dyn StagedWorkbookHook>) -> (WatcherService, Arc<Rec>, PathBuf) {
        let live = d.join("live");
        fs::create_dir_all(&live).unwrap();
        let rec = Arc::new(Rec::default());
        let svc = WatcherService::new(
            d.join("cfg.json"),
            d.join("stage"),
            rec.clone(),
            hook,
            fast_cfg(),
        );
        (svc, rec, live)
    }

    #[test]
    fn status_commands_and_persistence() {
        let d = tempfile::tempdir().unwrap();
        let (svc, _rec, live) = make(d.path(), Arc::new(NoopHook));
        assert_eq!(svc.status().state, WatchState::Stopped);
        assert!(svc.start().is_err(), "no folder yet");
        assert!(
            svc.set_folder(Some(d.path().join("nope").to_string_lossy().into_owned()))
                .is_err()
        );
        let st = svc
            .set_folder(Some(live.to_string_lossy().into_owned()))
            .unwrap();
        assert_eq!(st.state, WatchState::Paused);
        assert_eq!(svc.start().unwrap().state, WatchState::Watching);
        assert_eq!(svc.stop().unwrap().state, WatchState::Paused);
        svc.start().unwrap();
        // a second service over the same settings file resumes by itself
        svc.stop_worker();
        let rec2 = Arc::new(Rec::default());
        let svc2 = WatcherService::new(
            d.path().join("cfg.json"),
            d.path().join("stage"),
            rec2,
            Arc::new(NoopHook),
            fast_cfg(),
        );
        assert_eq!(
            svc2.status().folder.as_deref(),
            Some(live.to_string_lossy().as_ref())
        );
        svc2.resume();
        assert_eq!(svc2.status().state, WatchState::Watching);
        assert_eq!(svc2.set_folder(None).unwrap().state, WatchState::Stopped);
        assert!(!lock(&svc2.inner.settings).enabled);
    }

    #[test]
    fn emits_one_event_per_saved_version_and_calls_the_hook() {
        let d = tempfile::tempdir().unwrap();
        let hook = Arc::new(CountHook(Mutex::new(0)));
        let (svc, rec, live) = make(d.path(), hook.clone());
        svc.set_folder(Some(live.to_string_lossy().into_owned()))
            .unwrap();
        svc.start().unwrap();
        let f = live.join("party.xlsx");
        fs::write(live.join("~$party.xlsx"), b"lock").unwrap();
        fs::write(&f, b"first").unwrap();
        assert!(wait_for(|| lock(&rec.changed).len() == 1));
        let ev = lock(&rec.changed)[0].clone();
        assert_eq!(ev.model, "party");
        assert_eq!(fs::read(&ev.staged_path).unwrap(), b"first");
        // no change: no second event across several rescans
        thread::sleep(Duration::from_millis(500));
        assert_eq!(lock(&rec.changed).len(), 1);
        // a save of new content
        fs::write(&f, b"second version").unwrap();
        assert!(wait_for(|| lock(&rec.changed).len() == 2));
        assert_eq!(*lock(&hook.0), 2);
        assert_eq!(svc.status().last_change.unwrap().model, "party");
        assert!(svc.release_staged(&ev.staged_path));
        assert!(
            !svc.release_staged(&f.to_string_lossy()),
            "never deletes outside staging"
        );
        assert!(f.exists());
        svc.stop().unwrap();
    }

    #[test]
    fn our_own_write_is_not_ingested() {
        let d = tempfile::tempdir().unwrap();
        let (svc, rec, live) = make(d.path(), Arc::new(NoopHook));
        svc.set_folder(Some(live.to_string_lossy().into_owned()))
            .unwrap();
        let bytes = b"exported by the app".to_vec();
        svc.mark_written(&crate::intake::sha256_hex(&bytes));
        svc.start().unwrap();
        fs::write(live.join("out.xlsx"), &bytes).unwrap();
        thread::sleep(Duration::from_millis(700));
        assert!(lock(&rec.changed).is_empty());
        svc.stop().unwrap();
    }

    #[test]
    fn status_events_reach_the_sink() {
        let d = tempfile::tempdir().unwrap();
        let (svc, rec, live) = make(d.path(), Arc::new(NoopHook));
        svc.set_folder(Some(live.to_string_lossy().into_owned()))
            .unwrap();
        svc.start().unwrap();
        svc.stop().unwrap();
        let states: Vec<_> = lock(&rec.statuses).iter().map(|s| s.state).collect();
        assert!(states.contains(&WatchState::Watching));
        assert_eq!(states.last(), Some(&WatchState::Paused));
    }
}
