//! Excel live-sync P3: the desktop folder watcher (spec `Plan/Specs/Excel-Live-Sync.md` 4.2,
//! spike S1 in `Excel-Live-Sync-Spikes.md`).
//!
//! Pure Rust, no Tauri dependency: the Tauri shell (deferred) plugs in an [`service::EventSink`]
//! and wraps the functions of [`commands`]. Layers:
//! - [`rules`]: name filters, quiet windows, backoff schedule, echo memory (pure, unit tested)
//! - [`debounce`]: restartable quiet-window debouncer with injected time
//! - [`intake`]: settle, copy to the private staging dir, hash, read the `_sb` meta
//! - [`engine`]: folder scan that stages changed workbooks and drops echoes
//! - [`service`]: background thread (notify events + 60 s rescan), status, persisted folder
//! - [`hook`]: the single entry point X3 implements (`StagedWorkbookHook`)
//!
//! This crate never parses workbooks for sync, never talks to the server and never applies anything.
pub mod commands;
pub mod debounce;
pub mod engine;
pub mod hook;
pub mod intake;
pub mod rules;
pub mod service;
pub mod settings;

pub use intake::ChangedEvent;
pub use service::{
    EVENT_CHANGED, EVENT_STATUS, EventSink, ServiceCfg, WatchState, WatchStatus, WatcherService,
};
