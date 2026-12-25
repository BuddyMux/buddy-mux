#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![forbid(unsafe_code)]

mod operations;

use tauri::Manager;

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            // One shared assembly per application process; the file adapter is single-writer.
            let store_path = app.path().app_data_dir()?.join("operations.json");
            let runtime = buddymux_runtime::RuntimeAssembly::open(store_path);
            if !app.manage(runtime) {
                return Err(std::io::Error::other("runtime state was already initialized").into());
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            operations::operations_get,
            operations::operations_cancel,
        ])
        .run(tauri::generate_context!())
        .expect("failed to start BuddyMux desktop host");
}
