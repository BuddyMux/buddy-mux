#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![forbid(unsafe_code)]

fn main() {
    // The runtime assembly is intentionally a marker until the application
    // services and production IPC contracts are approved and implemented.
    let _runtime = buddymux_runtime::RuntimeAssembly;

    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("failed to start BuddyMux desktop host");
}
