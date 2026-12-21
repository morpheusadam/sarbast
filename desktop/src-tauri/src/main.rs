//! Desktop entry point: Tauri window with the watcher commands and the dialog plugin.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(feature = "gui")]
fn main() {
    let builder =
        sarbast_desktop::configure(tauri::Builder::default()).plugin(tauri_plugin_dialog::init());
    builder
        .run(tauri::generate_context!())
        .expect("error while running the Sarbast desktop shell");
}

#[cfg(not(feature = "gui"))]
fn main() {
    eprintln!("sarbast-desktop was built without the `gui` feature");
}
