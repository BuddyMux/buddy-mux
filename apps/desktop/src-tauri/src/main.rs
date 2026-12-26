#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![forbid(unsafe_code)]
#[cfg(all(dev, debug_assertions, target_os = "macos"))]
mod ipc_console_smoke;
mod operations;
use tauri::Manager;
fn register_operations<R: tauri::Runtime>(
    builder: tauri::Builder<R>,
) -> Result<tauri::Builder<R>, &'static str> {
    Ok(builder
        .manage(operations::operation_contracts()?)
        .invoke_handler(tauri::generate_handler![
            operations::operations_get,
            operations::operations_cancel
        ]))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    register_operations(tauri::Builder::default())?
        .setup(|app| {
            #[cfg(all(dev, debug_assertions, target_os = "macos"))]
            if std::env::var_os("BUDDYMUX_IPC_CONSOLE_SMOKE").as_deref() == Some("1".as_ref()) {
                return ipc_console_smoke::setup(app);
            }
            let store_path = app.path().app_data_dir()?.join("buddymux.db");
            let runtime = buddymux_runtime::RuntimeAssembly::open(store_path);
            if !app.manage(runtime) {
                return Err(std::io::Error::other("runtime state was already initialized").into());
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .map_err(Into::into)
}
