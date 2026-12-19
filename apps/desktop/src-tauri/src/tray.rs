//! 托盘（TrayIconBuilder）：菜单随网关状态机刷新，事件驱动，无任何轮询。
use crate::commands::GatewayControl;
use crate::state::{AppRuntime, event_names};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

/// 托盘菜单项 ID（菜单标识）
mod ids {
    pub const STATUS: &str = "status";
    pub const OPEN: &str = "open";
    pub const START: &str = "start_gateway";
    pub const STOP: &str = "stop_gateway";
    pub const QUIT: &str = "quit";
    pub const UPDATE: &str = "check_update";
}

/// 托盘句柄（托盘控件引用集合，状态刷新直接更新菜单项，无需重建菜单）
pub struct TrayHandle {
    icon: TrayIcon,
    status_item: MenuItem<tauri::Wry>,
    start_item: MenuItem<tauri::Wry>,
    stop_item: MenuItem<tauri::Wry>,
    update_item: MenuItem<tauri::Wry>,
}

/// 构建托盘（创建托盘图标与菜单，并绑定事件处理）
pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let status_item = MenuItem::with_id(app, ids::STATUS, "网关：读取中", false, None::<&str>)?;
    let show = MenuItem::with_id(app, ids::OPEN, "打开管理台", true, None::<&str>)?;
    let start_item = MenuItem::with_id(app, ids::START, "启动网关", true, None::<&str>)?;
    let stop_item = MenuItem::with_id(app, ids::STOP, "停止网关", true, None::<&str>)?;
    let update_item = MenuItem::with_id(app, ids::UPDATE, "检查更新…", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, ids::QUIT, "退出 BuddyMux", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&status_item, &separator, &show, &start_item, &stop_item, &update_item, &separator, &quit])?;

    // 中文名：托盘模板图 —— 直接 include_bytes 跟踪 PNG，避免 include_image 的缓存不随源文件变化重编。
    let icon_bytes = include_bytes!("../../assets/trayTemplate@2x.png");
    // 中文名：托盘源图像 —— 从模板图解码出的图片数据，交给托盘构造器。
    let tray_image = tauri::image::Image::from_bytes(icon_bytes)?;
    let icon = TrayIconBuilder::with_id("main-tray")
        // 32px 模板图按菜单栏 18pt 显示，并以模板模式呈现：菜单栏随深浅色自动反色。
        .icon_templated(tray_image)
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id.as_ref() {
            ids::OPEN => open_management(app),
            ids::START | ids::STOP => {
                let app = app.clone();
                let start = event.id.as_ref() == ids::START;
                tauri::async_runtime::spawn(async move {
                    let control = tray_control(&app);
                    let result = if start {
                        crate::commands::start_gateway_inner(&app, &control).await
                    } else {
                        crate::commands::stop_gateway_inner(&app, &control).await
                    };
                    if let Err(error) = result {
                        let _ = app.emit(event_names::APP_ERROR, serde_json::json!(error.public()));
                    }
                });
            }
            ids::UPDATE => {
                open_management(app);
                let _ = app.emit(crate::updater::OPEN_EVENT, ());
                let updater = app.state::<AppRuntime>().updater.clone();
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(message) = updater.check(&app).await {
                        if let Ok(error) = serde_json::from_str::<serde_json::Value>(&message) {
                            let _ = app.emit(event_names::APP_ERROR, error);
                        }
                    }
                });
            }
            ids::QUIT => crate::commands::quit_all(app.clone()),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            // 双击托盘图标打开管理台（与 Electron 行为一致）
            if let TrayIconEvent::DoubleClick { .. } = event {
                open_management(tray.app_handle());
            }
        })
        .build(app)?;

    app.manage(TrayHandle { icon, status_item, start_item, stop_item, update_item });
    refresh_tray(app);
    Ok(())
}

/// 从应用状态提取网关控制上下文（Arc 提取，State 借用不进入 async future）
fn tray_control(app: &AppHandle) -> GatewayControl {
    let runtime = app.state::<AppRuntime>();
    GatewayControl { service: runtime.service.clone(), gateway: runtime.gateway.clone() }
}

/// 打开管理台（显示并聚焦主窗口；窗口关闭=隐藏，不重建）
pub fn open_management(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// 刷新托盘（依据网关状态更新菜单可用态与提示文案）
pub fn refresh_tray(app: &AppHandle) {
    let Some(handle) = app.try_state::<TrayHandle>() else { return };
    let runtime = app.state::<AppRuntime>();
    let gateway = runtime.gateway.status();

    let label = match gateway.state.as_str() {
        "stopped" => "网关：已停止",
        "starting" => "网关：启动中",
        "running" => "网关：运行中",
        "stopping" => "网关：停止中",
        "error" => "网关：错误",
        _ => "网关：未知",
    };
    let _ = handle.status_item.set_text(label);
    let maintenance = runtime.service.is_maintenance();
    let _ = handle.start_item.set_enabled(!maintenance && (gateway.state == "stopped" || gateway.state == "error"));
    let _ = handle.stop_item.set_enabled(!maintenance && gateway.state == "running");
    let update = runtime.updater.state();
    let update_label = match update.version {
        Some(version) => format!("发现新版 v{version}"),
        None => "检查更新…".into(),
    };
    let _ = handle.update_item.set_text(update_label);
    let _ = handle.update_item.set_enabled(!maintenance);

    let reason = gateway.configuration_error.clone().or_else(|| gateway.error.clone());
    let tooltip = match reason.as_deref() {
        Some(text) => format!("BuddyMux：{label}（{}）", short_reason(text)),
        None => format!("BuddyMux：{label}"),
    };
    let _ = handle.icon.set_tooltip(Some(tooltip.as_str()));
}

/// 错误原因压缩为单行 60 字符（对齐原 trayTooltip 语义）
fn short_reason(text: &str) -> String {
    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.chars().take(60).collect()
}

/// 监听网关状态变化并刷新托盘（watch 订阅由状态机推送，无定时器）
pub fn spawn_tray_status_listener(app: AppHandle) {
    let mut receiver = {
        let runtime = app.state::<AppRuntime>();
        // 首帧：把当前网关状态同步给前端（前端 listen 事件，不轮询）
        if let Ok(state) = runtime.service.state() {
            let _ = app.emit(event_names::GATEWAY_STATE, &state.gateway);
        }
        runtime.gateway.subscribe()
    };
    tauri::async_runtime::spawn(async move {
        while receiver.changed().await.is_ok() {
            refresh_tray(&app);
        }
    });
}
