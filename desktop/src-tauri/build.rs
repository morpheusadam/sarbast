fn main() {
    // The Tauri build step (config, capabilities, icons) only matters for the real window build.
    // The commands are listed because the app page comes from the local server, and a page that is
    // not part of the bundle may only call what a capability names.
    #[cfg(feature = "gui")]
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "excel_watch_start",
            "excel_watch_stop",
            "excel_watch_status",
            "excel_watch_set_folder",
            "excel_watch_read_staged",
            "excel_watch_release_staged",
            "local_failure",
            "update_check",
            "update_install",
            "phones_status",
            "phones_set",
            "phones_link",
            "phones_forget",
        ]),
    ))
    .expect("tauri build step");
}
