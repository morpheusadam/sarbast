//! Sarbast desktop shell: registers the Live Excel Folder watcher with Tauri.
//!
//! - state: one [`WatcherService`] per app (settings and staged copies live in the app data dir)
//! - commands: the `excel_watch_*` names the UI adapter (`client-core/src/desktop.ts`) invokes
//! - events: `excel-sync://changed` and `excel-sync://status` are emitted through [`TauriSink`]
//! - updates: [`update`] looks for a newer signed version and installs it
//! - server: [`local`] runs the private database and server the window shows
//! - bridge: an init script installs `window.__SARBAST_DESKTOP__` (invoke, listen, pickFolder)
//!
//! Generic over the Tauri runtime so the wiring is testable on the mock runtime without a webview.
pub mod local;
pub mod phones;
mod update;

use sarbast_excel_watch::ChangedEvent;
use sarbast_excel_watch::commands;
use sarbast_excel_watch::hook::NoopHook;
use sarbast_excel_watch::service::{
    EVENT_CHANGED, EVENT_STATUS, EventSink, ServiceCfg, WatchStatus, WatcherService,
};
use std::sync::Arc;
use tauri::{
    AppHandle, Builder, Emitter, Manager, Runtime, State, WebviewUrl, WebviewWindowBuilder,
};

/// Installed into every webview before the app scripts run. `window.__TAURI__` exists because
/// `app.withGlobalTauri` is true; it is read lazily, at call time.
pub const BRIDGE_JS: &str = r#"
window.__SARBAST_DESKTOP__ = {
  invoke: (command, args) => window.__TAURI__.core.invoke(command, args),
  listen: (event, handler) =>
    window.__TAURI__.event.listen(event, (e) => handler(e.payload)),
  pickFolder: async () => {
    const picked = await window.__TAURI__.dialog.open({ directory: true, multiple: false });
    return typeof picked === "string" ? picked : null;
  },
};
"#;

/// Forwards watcher events to the webview as Tauri events.
pub struct TauriSink<R: Runtime> {
    app: AppHandle<R>,
}

impl<R: Runtime> TauriSink<R> {
    pub fn new(app: AppHandle<R>) -> Self {
        Self { app }
    }
}

impl<R: Runtime> EventSink for TauriSink<R> {
    fn emit_changed(&self, ev: &ChangedEvent) {
        if let Err(e) = self.app.emit(EVENT_CHANGED, ev) {
            tracing::warn!(error = %e, "could not emit {EVENT_CHANGED}");
        }
    }
    fn emit_status(&self, status: &WatchStatus) {
        if let Err(e) = self.app.emit(EVENT_STATUS, status) {
            tracing::warn!(error = %e, "could not emit {EVENT_STATUS}");
        }
    }
}

#[tauri::command]
fn excel_watch_start(svc: State<'_, WatcherService>) -> Result<WatchStatus, String> {
    commands::excel_watch_start(&svc)
}

#[tauri::command]
fn excel_watch_stop(svc: State<'_, WatcherService>) -> Result<WatchStatus, String> {
    commands::excel_watch_stop(&svc)
}

#[tauri::command]
fn excel_watch_status(svc: State<'_, WatcherService>) -> WatchStatus {
    commands::excel_watch_status(&svc)
}

#[tauri::command]
fn excel_watch_set_folder(
    svc: State<'_, WatcherService>,
    folder: Option<String>,
) -> Result<WatchStatus, String> {
    commands::excel_watch_set_folder(&svc, folder)
}

#[tauri::command]
fn excel_watch_read_staged(svc: State<'_, WatcherService>, staged_path: String) -> Option<Vec<u8>> {
    commands::excel_watch_read_staged(&svc, staged_path)
}

#[tauri::command]
fn excel_watch_release_staged(svc: State<'_, WatcherService>, staged_path: String) -> bool {
    commands::excel_watch_release_staged(&svc, staged_path)
}

/// Creates the watcher service, stores it as app state and resumes watching when it was on.
fn setup_watcher<R: Runtime>(app: &AppHandle<R>) -> Result<(), Box<dyn std::error::Error>> {
    let data = app.path().app_data_dir()?;
    let staging = data.join("excel-staging");
    std::fs::create_dir_all(&staging)?;
    let svc = WatcherService::new(
        data.join("excel-watch.json"),
        staging,
        Arc::new(TauriSink::new(app.clone())),
        Arc::new(NoopHook),
        ServiceCfg::default(),
    );
    svc.resume();
    app.manage(svc);
    Ok(())
}

/// Registers state, setup, the invoke handler and the main window (with the bridge script).
pub fn configure<R: Runtime>(builder: Builder<R>) -> Builder<R> {
    builder
        .setup(|app| {
            setup_watcher(app.handle())?;
            WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("Zmeryar Desktop")
                .inner_size(1280.0, 800.0)
                .initialization_script(BRIDGE_JS)
                // a link that leaves the app belongs in the person's own browser
                .on_new_window(|url, _| {
                    if matches!(url.scheme(), "http" | "https")
                        && let Err(e) = open::that_detached(url.as_str())
                    {
                        tracing::warn!(error = %e, "could not open the browser");
                    }
                    tauri::webview::NewWindowResponse::Deny
                })
                .build()?;
            local::start(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            excel_watch_start,
            excel_watch_stop,
            excel_watch_status,
            excel_watch_set_folder,
            excel_watch_read_staged,
            excel_watch_release_staged,
            local::local_failure,
            update::update_check,
            update::update_install,
            phones::phones_status,
            phones::phones_set,
            phones::phones_link,
            phones::phones_forget,
        ])
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::test::{INVOKE_KEY, MockRuntime, mock_builder, mock_context, noop_assets};
    use tauri::webview::InvokeRequest;
    use tauri::{
        WebviewWindow,
        ipc::{CallbackFn, InvokeBody},
    };

    fn app() -> (tauri::App<MockRuntime>, WebviewWindow<MockRuntime>) {
        let mut app = configure(mock_builder())
            .build(mock_context(noop_assets()))
            .expect("mock app");
        // Setup runs on the first loop iteration (the Ready event), as in a real app.
        #[allow(deprecated)] // one iteration is all the mock needs; run_return would block
        app.run_iteration(|_, _| {});
        let win = app.get_webview_window("main").expect("main window");
        (app, win)
    }

    fn call(
        win: &WebviewWindow<MockRuntime>,
        cmd: &str,
        body: serde_json::Value,
    ) -> Result<serde_json::Value, serde_json::Value> {
        tauri::test::get_ipc_response(
            win,
            InvokeRequest {
                cmd: cmd.into(),

                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: "http://tauri.localhost".parse().unwrap(),
                body: InvokeBody::Json(body),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            },
        )
        .map(|b| b.deserialize::<serde_json::Value>().unwrap())
    }

    #[test]
    fn commands_are_registered_and_guard_their_inputs() {
        let (_app, win) = app();
        // The mock app shares the real app data dir, so start from and return to a clean state.
        call(
            &win,
            "excel_watch_set_folder",
            serde_json::json!({ "folder": null }),
        )
        .expect("clear");
        assert!(
            call(&win, "update_check", serde_json::json!({}))
                .expect("check")
                .is_null()
        );
        let st = call(&win, "excel_watch_status", serde_json::json!({})).expect("status");
        assert_eq!(st["state"], "stopped");
        let bad = call(
            &win,
            "excel_watch_set_folder",
            serde_json::json!({ "folder": "/definitely/not/a/folder" }),
        );
        assert!(bad.is_err());
        let dir = tempfile::tempdir().unwrap();
        let st = call(
            &win,
            "excel_watch_set_folder",
            serde_json::json!({ "folder": dir.path().to_str().unwrap() }),
        )
        .expect("set folder");
        assert_eq!(st["state"], "paused");
        let read = call(
            &win,
            "excel_watch_read_staged",
            serde_json::json!({ "stagedPath": "/etc/passwd" }),
        )
        .expect("read staged");
        assert!(read.is_null());
        call(
            &win,
            "excel_watch_set_folder",
            serde_json::json!({ "folder": null }),
        )
        .expect("clear");
    }
}
