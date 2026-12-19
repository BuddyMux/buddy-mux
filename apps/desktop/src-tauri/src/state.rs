//! 应用状态（可靠性锚点）：持有内核、网关、退出标志；实现状态发布器驱动托盘与前端。
use crate::core::gateway::GatewayController;
use crate::core::models::GatewayStatus;
use crate::core::service::{ManagementService, StatePublisher};
use parking_lot::Mutex;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};

/// 事件名常量（主机事件通道）
pub mod event_names {
    pub const GATEWAY_STATE: &str = "gateway://state-changed";
    pub const CONFIG_MUTATED: &str = "config://mutated";
    pub const APP_ERROR: &str = "app://error";
}

/// Tauri 状态发布器（向 WebView 推送事件，替代轮询）
pub struct TauriPublisher {
    app: AppHandle,
}

impl TauriPublisher {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl StatePublisher for TauriPublisher {
    fn gateway_changed(&self, status: &GatewayStatus) {
        if status.state == "error" || status.configuration_error.is_some() {
            crate::diagnostics::record(crate::diagnostics::Event::GatewayFailed, None);
        }
        let _ = self.app.emit(event_names::GATEWAY_STATE, status);
    }

    fn config_mutated(&self) {
        let _ = self.app.emit(event_names::CONFIG_MUTATED, ());
    }
}

/// 应用运行时（应用状态锚点）
pub struct AppRuntime {
    pub service: Arc<ManagementService>,
    pub gateway: Arc<GatewayController>,
    /// 更新协调器仅由 Rust 持有安装与验签会话。
    pub updater: Arc<crate::updater::UpdateCoordinator>,
    /// 退出中标志（幂等退出）
    pub quitting: Mutex<bool>,
}

impl AppRuntime {
    pub fn new(service: Arc<ManagementService>, gateway: Arc<GatewayController>, updater: Arc<crate::updater::UpdateCoordinator>) -> Self {
        Self {
            service,
            gateway,
            updater,
            quitting: Mutex::new(false),
        }
    }
}
