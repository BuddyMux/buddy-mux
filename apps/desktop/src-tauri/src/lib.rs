//! BuddyMux Rust Host：Tauri 应用装配（可靠性锚点）。
mod clipboard;
mod diagnostics; // 本机诊断日志
pub mod commands;
pub mod core;
pub mod state;
pub mod tray;
pub mod updater;
mod platform_fs;

use core::credentials::CredentialStore;
use core::gateway::GatewayController;
use core::repository::Repository;
use core::service::ManagementService;
use core::targets::TargetManager;
use parking_lot::Mutex;
use state::{AppRuntime, TauriPublisher};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::Manager;

/// 路径约定（与旧 resolveRealPaths 一致，可由环境变量覆盖到隔离夹具）
fn resolve_paths() -> Result<(PathBuf, PathBuf, u16), String> {
    let data_dir = match std::env::var("BUDDYMUX_DATA_DIR") {
        Ok(path) => absolute_override(&path)?,
        Err(_) => platform_fs::data_dir().map_err(|_| "无法定位当前用户的数据目录".to_string())?,
    };
    let workbuddy = platform_fs::workbuddy_config_path() // 用户级模型配置文件
        .map_err(|_| "无法定位当前用户的 WorkBuddy 配置文件".to_string())?;
    let gateway_port = std::env::var("BUDDYMUX_GATEWAY_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(12322u16);
    Ok((data_dir, workbuddy, gateway_port))
}

/// 显式覆盖仍须绝对路径，不能落入未知工作目录。
fn absolute_override(path: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(path);
    if path.is_absolute() { Ok(path) } else { Err("数据目录覆盖必须为绝对路径".into()) }
}

/// 初始化内核（创建仓储、凭据、网关与管理服务）
fn build_runtime(app: &tauri::AppHandle) -> Result<AppRuntime, String> {
    let (data_dir, workbuddy_path, gateway_port) = resolve_paths()?;
    CredentialStore::prepare(&data_dir).map_err(|e| format!("数据库权限设置失败：{}", e.code()))?;
    let repo = Arc::new(Mutex::new(
        Repository::open(&data_dir.join("buddymux.db")).map_err(|e| format!("数据库初始化失败：{}", e.code()))?,
    ));
    CredentialStore::prepare(&data_dir).map_err(|e| format!("数据库权限设置失败：{}", e.code()))?;
    let credentials = Arc::new(CredentialStore::new(repo.clone()));
    let installation_id = repo.lock().installation_id.clone();
    let token_ref = format!("local-gateway-token:{installation_id}");
    credentials.initialize(&token_ref)
        .map_err(|e| format!("主库凭据校验失败（{}）；未读取旧库或钥匙串，未更换已有令牌。请先核验并备份原数据", e.code()))?;
    let token = credentials.get(&token_ref)
        .map_err(|e| format!("本机网关凭据读取失败：{}", e.code()))?
        .filter(|bundle| !bundle.api_key.is_empty())
        .ok_or_else(|| "主库缺少有效网关令牌；原数据保留，未生成替代令牌".to_string())?
        .api_key;

    let publisher: Arc<dyn core::service::StatePublisher> = Arc::new(TauriPublisher::new(app.clone()));
    let targets = Arc::new(Mutex::new(TargetManager::new(
        repo.clone(), token.clone(), "real".into(), workbuddy_path.to_string_lossy().into_owned(), gateway_port,
    )));
    let service = Arc::new(ManagementService::new(
        repo,
        credentials,
        targets,
        publisher,
        "real".into(),
        workbuddy_path.to_string_lossy().into_owned(),
        token,
        gateway_port,
    ));
    let gateway = Arc::new(GatewayController::new(gateway_port));
    let updater = Arc::new(updater::UpdateCoordinator::new(app));
    Ok(AppRuntime::new(service, gateway, updater))
}

/// 运行应用（应用启动入口）
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::open_management(app);
        }))
        .setup(|app| {
            let handle = app.handle().clone();
            let runtime = build_runtime(&handle).map_err(|message| {
                std::io::Error::new(std::io::ErrorKind::Other, message)
            })?;
            let service = runtime.service.clone();
            let gateway = runtime.gateway.clone();
            let updater = runtime.updater.clone();
            app.manage(runtime);
            updater.spawn_automatic(handle.clone());
            tauri::async_runtime::spawn(async move {
                // 监听器内部依赖 Tokio context；Tauri setup 同步段没有该 context，必须先进入 async runtime。
                service.clone().spawn_recovery_listener(gateway.clone());
                if let Err(error) = service.restore_gateway(&gateway).await {
                    service.record_error(format!("启动恢复未完成：{}", error.public().message));
                }
            });
            tray::setup_tray(&handle).map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()))?;
            tray::spawn_tray_status_listener(handle);
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // 关窗口 = 隐藏到托盘；服务与网关都不受影响。
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_state,
            commands::get_update_state,
            commands::check_update,
            commands::download_update,
            commands::install_update,
            commands::gateway_token,
            commands::write_clipboard_text,
            commands::provider_api_key,
            commands::start_gateway,
            commands::stop_gateway,
            commands::apply_gateway,
            commands::create_provider,
            commands::update_provider,
            commands::delete_provider,
            commands::discover_models,
            commands::create_route,
            commands::update_route,
            commands::delete_route,
            commands::target_presets,
            commands::detect_targets,
            commands::create_target,
            commands::update_target,
            commands::remove_target,
            commands::preview_target,
            commands::commit_target,
            commands::export_definitions,
            commands::import_definitions,
            commands::export_diagnostics,
        ])
        .run(tauri::generate_context!())
        .expect("BuddyMux 启动失败");
}

#[cfg(test)]
mod path_tests {
    use super::*;

    #[test]
    fn explicit_data_paths_cannot_fall_back_to_working_directory() {
        assert!(absolute_override("").is_err());
        assert!(absolute_override("relative/fixture").is_err());
        let fixture = std::env::temp_dir().join("buddymux-path-fixture");
        assert_eq!(absolute_override(fixture.to_str().unwrap()).unwrap(), fixture);
    }
}
