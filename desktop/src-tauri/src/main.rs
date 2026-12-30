//! Desktop entry point: Tauri window with the watcher commands and the dialog plugin.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(feature = "gui")]
fn main() {
    let builder = sarbast_desktop::configure(tauri::Builder::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build());
    builder
        .build(tauri::generate_context!())
        .expect("error while building the Sarbast desktop shell")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                sarbast_desktop::local::finish(app);
            }
        });
}

#[cfg(not(feature = "gui"))]
fn main() {
    eprintln!("sarbast-desktop was built without the `gui` feature");
}
