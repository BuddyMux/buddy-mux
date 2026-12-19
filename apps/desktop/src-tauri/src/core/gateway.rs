//! 进程内网关（网关服务）：axum 回环监听 + 状态机 + 停止排空。
//! 快照由内核提供；HTTP 层按请求捕获快照，不持有内核仓储锁。
use super::errors::{AppError, AppResult};
use super::http::HttpState;
use super::models::{GatewayStatus, RuntimeSnapshot};
use std::sync::atomic::Ordering;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::sync::{watch, RwLock};

/// 网关控制器（网关生命周期管理）
pub struct GatewayController {
    port: u16,
    status: watch::Sender<GatewayStatus>,
    http: RwLock<Option<HttpState>>,
    handle: RwLock<Option<tokio::task::JoinHandle<()>>>,
    shutdown: RwLock<Option<watch::Sender<bool>>>,
    exit: watch::Sender<()>,
    grace: Duration,
}

impl GatewayController {
    /// 创建网关控制器（构造控制器）。
    pub fn new(port: u16) -> Self {
        Self::new_with_grace(port, Duration::from_secs(5))
    }

    /// 创建可配置停止期限的控制器（测试隔离夹具）。
    pub fn new_with_grace(port: u16, grace: Duration) -> Self {
        let initial = GatewayStatus {
            state: "stopped".into(),
            version: None,
            port,
            error: None,
            configuration_error: None,
        };
        let (status, _) = watch::channel(initial);
        let (exit, _) = watch::channel(());
        Self { port, status, http: RwLock::new(None), handle: RwLock::new(None), shutdown: RwLock::new(None), exit, grace }
    }

    /// 当前状态（网关状态视图）
    pub fn status(&self) -> GatewayStatus {
        self.status.borrow().clone()
    }

    /// 订阅状态变化（状态推送源）
    pub fn subscribe(&self) -> watch::Receiver<GatewayStatus> {
        self.status.subscribe()
    }

    /// 订阅意外退出（崩溃恢复信号）。
    pub fn subscribe_exit(&self) -> watch::Receiver<()> {
        self.exit.subscribe()
    }

    /// 消费一次意外退出信号（恢复循环确认）。
    pub async fn acknowledge_exit(receiver: &mut watch::Receiver<()>) {
        let _ = receiver.changed().await;
    }

    /// 模拟意外退出（隔离测试夹具）。
    #[cfg(test)]
    pub(crate) fn signal_unexpected_exit(&self) {
        self.set_state(|s| {
            s.state = "error".into();
            s.version = None;
        });
        let _ = self.exit.send(());
    }

    fn set_state(&self, mutate: impl FnOnce(&mut GatewayStatus)) {
        self.status.send_modify(mutate);
    }

    /// 启动网关（显式启动：绑定回环端口并加载指定快照）
    pub async fn start(&self, snapshot: RuntimeSnapshot) -> AppResult<()> {
        if self.status.borrow().state == "running" { return Ok(()); }
        self.set_state(|s| {
            s.state = "starting".into();
            s.error = None;
            s.configuration_error = None;
        });
        let listener = TcpListener::bind(("127.0.0.1", self.port)).await.map_err(|_| {
            self.set_state(|s| {
                s.state = "stopped".into();
                s.error = Some("网关端口不可用".into());
            });
            AppError::OperationFailed
        })?;
        let port = listener.local_addr().map_err(|_| AppError::OperationFailed)?.port();
        let version = snapshot.version;
        let state = HttpState::new(snapshot, format!("127.0.0.1:{port}"));
        let router = super::http::router(state.clone());
        let (shutdown, mut shutdown_rx) = watch::channel(false);
        let task_state = state.clone();
        let status_tx = self.status.clone();
        let exit_tx = self.exit.clone();
        let handle = tokio::spawn(async move {
            let served = axum::serve(listener, router)
                .with_graceful_shutdown(async move { let _ = shutdown_rx.changed().await; })
                .await;
            if task_state.stopping.load(Ordering::Acquire) { return; }
            if served.is_err() { status_tx.send_modify(|s| s.error = Some("网关服务异常".into())); }
            status_tx.send_modify(|s| {
                s.state = "error".into();
                s.version = None;
            });
            let _ = exit_tx.send(());
        });
        *self.http.write().await = Some(state);
        *self.shutdown.write().await = Some(shutdown);
        *self.handle.write().await = Some(handle);
        self.set_state(|s| {
            s.state = "running".into();
            s.version = Some(version);
            s.port = port;
            s.error = None;
        });
        Ok(())
    }

    /// 应用新快照（运行中保存后自动应用）
    pub async fn apply(&self, snapshot: RuntimeSnapshot) -> AppResult<()> {
        if self.status.borrow().state != "running" { return Err(AppError::OperationFailed); }
        let state = self.http.read().await.clone().ok_or(AppError::OperationFailed)?;
        if state.stopping.load(Ordering::Acquire) { return Err(AppError::OperationFailed); }
        let version = snapshot.version;
        state.apply_snapshot(snapshot).await;
        self.set_state(|s| {
            s.version = Some(version);
            s.error = None;
        });
        Ok(())
    }

    /// 停止网关（网关停止操作）：拒绝新请求、排空在途、按期限取消。
    pub async fn stop(&self) -> AppResult<()> {
        if self.status.borrow().state == "stopped" { return Ok(()); }
        self.set_state(|s| s.state = "stopping".into());
        let state = self.http.read().await.clone();
        if let Some(state) = &state {
            state.stopping.store(true, Ordering::Release);
            let mut active = state.subscribe_active();
            if *active.borrow() > 0 {
                let _ = tokio::time::timeout(self.grace, async {
                    while *active.borrow() > 0 && active.changed().await.is_ok() {}
                }).await;
            }
            if state.active_count() > 0 { state.abort_all(); }
        }
        if let Some(shutdown) = self.shutdown.write().await.take() { let _ = shutdown.send(true); }
        if let Some(mut handle) = self.handle.write().await.take() {
            // 空闲长连接可能阻塞 graceful shutdown，截止后必须回收服务任务。
            if tokio::time::timeout(self.grace, &mut handle).await.is_err() {
                handle.abort();
                let _ = handle.await;
            }
        }
        *self.http.write().await = None;
        self.set_state(|s| {
            s.state = "stopped".into();
            s.version = None;
        });
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 永不完成的服务句柄也必须在截止后 abort 并回收，不能阻塞更新或退出。
    #[tokio::test]
    async fn stop_aborts_and_reaps_stalled_server_task() {
        let gateway = GatewayController::new_with_grace(0, Duration::from_millis(15));
        gateway.set_state(|status| status.state = "running".into());
        *gateway.handle.write().await = Some(tokio::spawn(std::future::pending()));
        tokio::time::timeout(Duration::from_secs(1), gateway.stop()).await.unwrap().unwrap();
        assert!(gateway.handle.read().await.is_none());
        assert_eq!(gateway.status().state, "stopped");
    }
}
