//! Updates from inside the program: asks the release page for a newer signed installer and, when the
//! person says yes, downloads it, closes the books properly and hands over to the installer, which
//! opens the new version. The signature is checked against the key in `tauri.conf.json`.

use serde::Serialize;
use tauri::{AppHandle, Runtime};

/// `{ done, total }` in bytes while the installer is on its way; `total` is null when unknown.
#[cfg(feature = "gui")]
const EVENT_PROGRESS: &str = "update://progress";

#[derive(Clone, Debug, Serialize)]
pub struct Found {
    version: String,
    current: String,
    notes: Option<String>,
}

#[cfg(feature = "gui")]
async fn find<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<Option<tauri_plugin_updater::Update>, String> {
    use tauri_plugin_updater::UpdaterExt;
    let closing = app.clone();
    app.updater_builder()
        // the installer replaces the programs: back up and stop the database before it starts
        .on_before_exit(move || crate::local::finish(&closing))
        .build()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())
}

#[cfg(feature = "gui")]
#[tauri::command]
pub async fn update_check<R: Runtime>(app: AppHandle<R>) -> Result<Option<Found>, String> {
    Ok(find(&app).await?.map(|u| Found {
        version: u.version,
        current: u.current_version,
        notes: u.body,
    }))
}

/// Does not come back when it works: the program ends and the installer opens the new one.
#[cfg(feature = "gui")]
#[tauri::command]
pub async fn update_install<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    use tauri::Emitter;
    let update = find(&app).await?.ok_or("no newer version")?;
    let mut done = 0;
    let installer = update
        .download(
            |part, total| {
                done += part;
                let _ = app.emit(
                    EVENT_PROGRESS,
                    serde_json::json!({ "done": done, "total": total }),
                );
            },
            || {},
        )
        .await
        .map_err(|e| {
            tracing::error!(error = %e, "could not download the update");
            e.to_string()
        })?;
    update.install(installer).map_err(|e| {
        tracing::error!(error = %e, "could not install the update");
        e.to_string()
    })
}

// The mock window has no updater: nothing is ever newer.
#[cfg(not(feature = "gui"))]
#[tauri::command]
pub async fn update_check<R: Runtime>(_app: AppHandle<R>) -> Result<Option<Found>, String> {
    Ok(None)
}

#[cfg(not(feature = "gui"))]
#[tauri::command]
pub async fn update_install<R: Runtime>(_app: AppHandle<R>) -> Result<(), String> {
    Err("no newer version".into())
}
