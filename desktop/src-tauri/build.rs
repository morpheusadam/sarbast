fn main() {
    // The Tauri build step (config, capabilities, icons) only matters for the real window build.
    #[cfg(feature = "gui")]
    tauri_build::build();
}
