//! Tauri command layer. The Tauri shell is not in this repository yet (deferred, see
//! `docs/DECISIONS.md` F-05), so the commands are plain functions over [`WatcherService`] with the
//! exact names and JSON shapes the desktop adapter in `ui/packages/client-core/src/desktop.ts`
//! calls. Wiring in the shell is one `#[tauri::command]` wrapper per function, for example:
//!
//! ```ignore
//! #[tauri::command]
//! fn excel_watch_status(svc: tauri::State<'_, WatcherService>) -> WatchStatus { commands::excel_watch_status(&svc) }
//! ```
//!
//! and an `EventSink` that calls `app.emit(EVENT_CHANGED, ev)` / `app.emit(EVENT_STATUS, st)`.
use crate::service::{WatchStatus, WatcherService};

/// Tauri command names, as invoked by the UI adapter.
pub const CMD_START: &str = "excel_watch_start";
pub const CMD_STOP: &str = "excel_watch_stop";
pub const CMD_STATUS: &str = "excel_watch_status";
pub const CMD_SET_FOLDER: &str = "excel_watch_set_folder";
pub const CMD_READ_STAGED: &str = "excel_watch_read_staged";
pub const CMD_RELEASE_STAGED: &str = "excel_watch_release_staged";

pub fn excel_watch_start(svc: &WatcherService) -> Result<WatchStatus, String> {
    svc.start()
}
pub fn excel_watch_stop(svc: &WatcherService) -> Result<WatchStatus, String> {
    svc.stop()
}
pub fn excel_watch_status(svc: &WatcherService) -> WatchStatus {
    svc.status()
}
/// `folder: null` clears the folder.
pub fn excel_watch_set_folder(
    svc: &WatcherService,
    folder: Option<String>,
) -> Result<WatchStatus, String> {
    svc.set_folder(folder)
}
/// The staged workbook bytes for the ingest call (None when the path is outside the staging dir).
pub fn excel_watch_read_staged(svc: &WatcherService, staged_path: String) -> Option<Vec<u8>> {
    svc.read_staged(&staged_path)
}
/// Delete a staged copy once its changeset exists.
pub fn excel_watch_release_staged(svc: &WatcherService, staged_path: String) -> bool {
    svc.release_staged(&staged_path)
}
