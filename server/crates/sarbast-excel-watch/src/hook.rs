//! HOOK POINT FOR X3 (ingest / review / sync.apply).
//!
//! The watcher stages a settled workbook and calls [`StagedWorkbookHook::on_staged_workbook`]
//! exactly once per new file version, right after it emits the `excel-sync://changed` event.
//! X3 implements this trait (guard the zip, read the workbook, submit `xs.ingest`, build the
//! review change set) and passes it to `WatcherService::new`. Until then [`NoopHook`] is used.
//!
//! The hook runs on the watcher thread: keep it quick or hand the work to a queue. The staged copy
//! at `ev.staged_path` stays on disk until X3 calls `WatcherService::release_staged`.
//! For a workbook the app wrote itself, call `WatcherService::mark_written(sha256)` BEFORE the
//! file is replaced, so the echo is dropped by hash.
use crate::intake::ChangedEvent;

/// Result of the hook: `Handled` (X3 took the file) or `Ignored` (nothing to do, e.g. a duplicate).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HookOutcome {
    Handled,
    Ignored,
}

pub trait StagedWorkbookHook: Send + Sync {
    /// X3 ENTRY POINT: a workbook the user saved is staged and ready to ingest.
    fn on_staged_workbook(&self, ev: &ChangedEvent) -> HookOutcome;
}

/// Default hook: does nothing (X4 ships the watcher only).
#[derive(Debug, Default, Clone, Copy)]
pub struct NoopHook;

impl StagedWorkbookHook for NoopHook {
    fn on_staged_workbook(&self, _ev: &ChangedEvent) -> HookOutcome {
        HookOutcome::Ignored
    }
}
