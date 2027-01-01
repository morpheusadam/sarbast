//! The program on one computer: starts the private database and server behind the window, opens
//! the app at the server's address, and makes a backup on the way out.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use sarbast_host::{Host, HostError, Layout, Phones};
use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime, State, Url};

const BACKUP_EVERY: Duration = Duration::from_secs(24 * 60 * 60);

#[derive(Default)]
pub struct Local(Mutex<Phase>, OnceLock<Arc<Phones>>);

#[derive(Default)]
enum Phase {
    #[default]
    Starting,
    Running(Box<Host>),
    Failed(Failure),
    Ended,
}

/// What the opening page shows when the start failed. `code` picks the text in
/// `splash/messages.js`; `detail` is for whoever helps.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Failure {
    code: &'static str,
    detail: String,
}

impl From<HostError> for Failure {
    fn from(e: HostError) -> Self {
        let code = match e {
            HostError::AlreadyRunning => "already_open",
            HostError::DatabaseVersion { .. } => "database_version",
            _ => "other",
        };
        Self {
            code,
            detail: e.to_string(),
        }
    }
}

impl Local {
    fn phase(&self) -> std::sync::MutexGuard<'_, Phase> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Kept beside the phase, which a running backup holds on to.
    pub fn phones(&self) -> Option<&Phones> {
        self.1.get().map(Arc::as_ref)
    }
}

/// Asked by the opening page until the window moves on to the app.
#[tauri::command]
pub fn local_failure(local: State<'_, Local>) -> Option<Failure> {
    match &*local.phase() {
        Phase::Failed(f) => Some(f.clone()),
        _ => None,
    }
}

/// Where the installer puts the programs (`tools/windows-program.ps1` fills the same folders).
fn layout(resources: &Path, data: PathBuf) -> Layout {
    // Tauri answers with a `\\?\` path on Windows, which the PostgreSQL programs cannot follow
    let program = dunce::simplified(resources).join("program");
    Layout {
        pg_bin: program.join("pg").join("bin"),
        server: program.join(format!("sarbast-server{}", std::env::consts::EXE_SUFFIX)),
        apps: program.join("apps"),
        web_root: program,
        data,
    }
}

pub fn start<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    // Not the app's own data folder: the uninstaller offers to empty that one.
    let data = app.path().local_data_dir()?.join("Sarbast Data");
    let layout = layout(&app.path().resource_dir()?, data);
    if layout.server.is_file() {
        log_to(&layout.data.join("logs"));
    }
    app.manage(Local::default());
    let app = app.clone();
    std::thread::spawn(move || run(&app, layout));
    Ok(())
}

/// A window program has no console, so what goes wrong is kept in a file, new on every start.
fn log_to(dir: &Path) {
    let file =
        std::fs::create_dir_all(dir).and_then(|()| std::fs::File::create(dir.join("desktop.log")));
    if let Ok(f) = file {
        let _ = tracing_subscriber::fmt()
            .with_ansi(false)
            .with_writer(Mutex::new(f))
            .try_init();
    }
}

fn run<R: Runtime>(app: &AppHandle<R>, layout: Layout) {
    let local = app.state::<Local>();
    let host = match Host::start(layout) {
        Ok(h) => h,
        Err(e) => {
            tracing::error!(error = %e, "could not start");
            *local.phase() = Phase::Failed(e.into());
            return;
        }
    };
    // the window may still hold the last version's page under the plain address
    let url = format!("{}/?v={}", host.url(), env!("CARGO_PKG_VERSION"));
    {
        let mut phase = local.phase();
        if matches!(*phase, Phase::Ended) {
            return; // closed while starting; dropping the host stops the children
        }
        if let Some(p) = host.phones() {
            let _ = local.1.set(p);
        }
        *phase = Phase::Running(Box::new(host));
    }
    if let (Some(w), Ok(url)) = (app.get_webview_window("main"), Url::parse(&url))
        && let Err(e) = w.navigate(url)
    {
        tracing::error!(error = %e, "could not open the app");
    }
    // a shop may leave the program open for weeks
    loop {
        std::thread::sleep(BACKUP_EVERY);
        match &*local.phase() {
            Phase::Running(h) => {
                if let Err(e) = h.backup() {
                    tracing::error!(error = %e, "daily backup failed");
                }
            }
            _ => return,
        }
    }
}

/// The window is closed: back up, then stop everything.
pub fn finish<R: Runtime>(app: &AppHandle<R>) {
    let Some(local) = app.try_state::<Local>() else {
        return;
    };
    let phase = std::mem::replace(&mut *local.phase(), Phase::Ended);
    if let Phase::Running(host) = phase {
        if let Err(e) = host.backup() {
            tracing::error!(error = %e, "closing backup failed");
        }
        if let Err(e) = host.stop() {
            tracing::error!(error = %e, "could not stop cleanly");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn programs_get_plain_windows_paths() {
        let l = layout(Path::new(r"\\?\C:\Sarbast"), PathBuf::from(r"C:\books"));
        assert_eq!(l.pg_bin, Path::new(r"C:\Sarbast\program\pg\bin"));
        assert_eq!(l.web_root, Path::new(r"C:\Sarbast\program"));
    }
}
