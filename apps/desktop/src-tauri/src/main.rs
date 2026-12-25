#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![forbid(unsafe_code)]

use tauri::Manager;

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            // One shared assembly per application process; the file adapter is single-writer.
            let store_path = app.path().app_data_dir()?.join("operations.json");
            app.manage(buddymux_runtime::RuntimeAssembly::open(store_path));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("failed to start BuddyMux desktop host");
}
