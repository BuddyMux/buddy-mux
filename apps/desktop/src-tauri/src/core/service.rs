//! 业务内核服务（管理中枢）：串行队列 + 版本链 + 恢复点 + 网关状态机协调。
//! 对齐 ADR-005/008/009 语义；所有写操作经串行队列，状态发布供托盘与前端订阅。
use super::credentials::CredentialStore;
use super::errors::{AppError, AppResult};
use super::models::{
    AppState, Definitions, GatewayStatus, PublicProvider, Versions, WorkbuddyStatus,
};
use super::repository::Repository;
use super::routing::build_snapshot;
use super::targets::TargetManager;
use parking_lot::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// 状态发布器（状态变化监听），由 Host 注入以驱动托盘与前端事件
pub trait StatePublisher: Send + Sync {
    /// 网关状态已变化
    fn gateway_changed(&self, status: &GatewayStatus);
    /// 配置已变更
    fn config_mutated(&self);
}

/// 内核服务（管理服务内核）
pub struct ManagementService {
    repo: Arc<Mutex<Repository>>,
    credentials: Arc<CredentialStore>,
    targets: Arc<Mutex<TargetManager>>,
    publisher: Arc<dyn StatePublisher>,
    mode: String,
    workbuddy_path: String,
    token: String,
    gateway_port: u16,
    /// 串行队列尾（写操作串行化，等价于旧 tail Promise）
    tail: tokio::sync::Mutex<()>,
    gateway: Arc<Mutex<GatewayStatus>>,
    last_error: Mutex<Option<String>>,
    configuration_error: Mutex<Option<String>>,
    /// 当前生效快照版本号（applied）
    applied: Mutex<Option<u64>>,
    /// 崩溃恢复已尝试次数（限次计数）
    recovery_attempts: Mutex<usize>,
    /// 用户主动停止后抑制自动恢复（恢复抑制标志）
    recovery_suppressed: AtomicBool,
    /// 崩溃恢复基础退避（恢复退避间隔）
    recovery_delay: Duration,
    /// 安装或退出期间拒绝业务写入。
    maintenance: AtomicBool,
}

/// 更新维护会话：持有写队列，离开作用域恢复原恢复策略并释放门禁。
pub struct UpdatePreparation<'a> {
    service: &'a ManagementService,
    _write: Option<tokio::sync::MutexGuard<'a, ()>>,
    recovery_suppressed: bool,
    snapshot: Option<super::models::RuntimeSnapshot>,
}

impl UpdatePreparation<'_> {
    /// 安装失败仅恢复安装前正在运行的快照，不读取较新的保存配置。
    pub async fn rollback(&self, gateway: &super::gateway::GatewayController) -> AppResult<()> {
        let result = match &self.snapshot {
            Some(snapshot) => gateway.start(snapshot.clone()).await,
            None => Ok(()),
        };
        self.service.publish_gateway_configuration(gateway.status(), result.as_ref().err().map(|_| "更新安装失败，原网关恢复失败，请手动重试".into()));
        if result.is_err() { self.service.record_error("更新安装失败，原网关未能恢复，请检查网关状态"); }
        result
    }
}

impl Drop for UpdatePreparation<'_> {
    fn drop(&mut self) {
        self.service.recovery_suppressed.store(self.recovery_suppressed, Ordering::Release);
        self.service.maintenance.store(false, Ordering::Release);
    }
}

impl ManagementService {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        repo: Arc<Mutex<Repository>>,
        credentials: Arc<CredentialStore>,
        targets: Arc<Mutex<TargetManager>>,
        publisher: Arc<dyn StatePublisher>,
        mode: String,
        workbuddy_path: String,
        token: String,
        gateway_port: u16,
    ) -> Self {
        let status = GatewayStatus {
            state: "stopped".into(),
            version: None,
            port: gateway_port,
            error: None,
            configuration_error: None,
        };
        Self {
            repo,
            credentials,
            targets,
            publisher,
            mode,
            workbuddy_path,
            token,
            gateway_port,
            tail: tokio::sync::Mutex::new(()),
            gateway: Arc::new(Mutex::new(status)),
            last_error: Mutex::new(None),
            configuration_error: Mutex::new(None),
            applied: Mutex::new(None),
            recovery_attempts: Mutex::new(0),
            recovery_suppressed: AtomicBool::new(false),
            recovery_delay: Duration::from_secs(1),
            maintenance: AtomicBool::new(false),
        }
    }

    /// 调整隔离测试的恢复退避（测试夹具配置）。
    pub fn with_recovery_delay(mut self, delay: Duration) -> Self {
        self.recovery_delay = delay;
        self
    }

    /// 读取完整状态（供 get_state 命令与托盘）
    pub fn state(&self) -> AppResult<AppState> {
        let repo = self.repo.lock();
        let definitions = repo.definitions().map_err(|error| match error {
            AppError::DatabaseReadFailed => AppError::DatabaseReadFailed,
            _ => AppError::StateDefinitionsFailed,
        })?;
        let versions = repo.versions().map_err(|_| AppError::StateVersionsFailed)?;
        let gateway = self.gateway_status();
        let workbuddy = WorkbuddyStatus {
            path: self.workbuddy_path.clone(),
            last_backup: repo.meta("workbuddy_last_backup").unwrap_or(None),
            last_error: repo.meta("workbuddy_last_error").unwrap_or(None),
            client_refresh: "unverified".into(),
        };
        drop(repo);

        let (targets, target_error) = match self.targets.lock().public_state() {
            Ok(targets) => (targets, None),
            Err(error) => (Vec::new(), Some(format!("工具接入状态暂不可用：{error}"))),
        };
        let mut last_error = self.last_error.lock().clone();
        if last_error.is_none() { last_error = target_error; }
        Ok(AppState {
            mode: self.mode.clone(),
            providers: definitions.providers.into_iter().map(PublicProvider::from).collect(),
            routes: definitions.routes,
            versions,
            gateway,
            workbuddy,
            targets,
            last_error,
        })
    }

    /// 读取本机网关 Bearer（只在用户主动查看时下发）
    pub fn gateway_token(&self) -> String {
        self.token.clone()
    }

    /// 读取指定 Provider 的 API Key（仅编辑时用）
    pub fn provider_api_key(&self, id: &str) -> AppResult<String> {
        let provider = self.repo.lock().definitions()?.providers.into_iter().find(|p| p.id == id).ok_or(AppError::NotFound)?;
        match provider.credential_ref {
            None => Ok(String::new()),
            Some(reference) => Ok(self.credentials.get(&reference)?.ok_or(AppError::CredentialsMissing)?.api_key),
        }
    }

    /// 读取指定 Provider 凭据（发现/投影使用）。
    pub fn provider_credentials(&self, id: &str) -> AppResult<super::models::CredentialBundle> {
        let provider = self.repo.lock().definitions()?.providers.into_iter().find(|provider| provider.id == id).ok_or(AppError::NotFound)?;
        match provider.credential_ref {
            Some(reference) => self.credentials.get(&reference)?.ok_or(AppError::CredentialsMissing),
            None => Ok(super::models::CredentialBundle { api_key: String::new(), headers: Default::default() }),
        }
    }

    /// 更新网关状态并发布事件（状态变化才通知）
    pub fn update_gateway(&self, mut next: GatewayStatus) {
        let error = self.configuration_error.lock();
        next.configuration_error.clone_from(&error);
        let changed = {
            let mut current = self.gateway.lock();
            if *current == next {
                false
            } else {
                *current = next.clone();
                true
            }
        };
        drop(error);
        if changed {
            self.publisher.gateway_changed(&next);
        }
    }

    /// 当前网关状态
    pub fn gateway_status(&self) -> GatewayStatus {
        self.gateway.lock().clone()
    }

    /// 运行模式（演示/真实）
    pub fn mode(&self) -> &str {
        &self.mode
    }

    /// 网关端口
    pub fn gateway_port(&self) -> u16 {
        self.gateway_port
    }

    /// 应用指定版本的网关快照并登记恢复点；调用方须持有写队列锁。
    pub async fn apply_definitions(&self, gateway: &super::gateway::GatewayController, version: u64, definitions: &Definitions, start: bool) -> AppResult<()> {
        let result = async {
            let snapshot = self.snapshot(version, definitions)?;
            if start && gateway.status().state != "running" {
                gateway.start(snapshot).await?;
            } else {
                gateway.apply(snapshot).await?;
            }
            let previous = {
                let repo = self.repo.lock();
                let previous = repo.restore_point()?;
                repo.commit_applied(version, definitions)?;
                previous
            };
            *self.applied.lock() = Some(version);
            if let Some((_, previous)) = previous {
                for reference in previous.providers.iter().filter_map(|provider| provider.credential_ref.as_deref()) {
                    if !definitions.providers.iter().any(|provider| provider.credential_ref.as_deref() == Some(reference)) {
                        self.cleanup_credential(reference);
                    }
                }
            }
            Ok(())
        }.await;
        self.publish_gateway_configuration(gateway.status(), result.as_ref().err().map(|_| "网关配置未生效，请重试".into()));
        result
    }

    /// 显式启动：重置限次并允许自动恢复（恢复状态重置）。
    pub fn reset_recovery(&self) {
        *self.recovery_attempts.lock() = 0;
        self.recovery_suppressed.store(false, Ordering::Release);
    }

    /// 用户主动停止：抑制服务重启与崩溃自动恢复（恢复抑制）。
    pub fn suppress_recovery(&self) {
        self.recovery_suppressed.store(true, Ordering::Release);
    }

    /// 按恢复点启动网关（恢复启动）；恢复点版本可低于当前保存版本。
    async fn restore_from(&self, gateway: &super::gateway::GatewayController, version: u64, definitions: &Definitions) -> AppResult<()> {
        let result = async {
            let snapshot = self.snapshot(version, definitions)?;
            gateway.start(snapshot).await?;
            self.repo.lock().mark_restored(version, definitions)?;
            *self.applied.lock() = Some(version);
            Ok(())
        }.await;
        // 恢复成败都同步控制器真实状态：控制器内部漂移不经过发布器，漏同步会让前端 get_state 一直读到旧状态。
        self.publish_gateway_configuration(gateway.status(), result.as_ref().err().map(|_| "恢复上次应用的网关配置失败，请检查凭据与上游后重试或重新应用".into()));
        result
    }

    /// 应用启动时恢复网关（启动恢复）：期望停止则保持停止。
    pub async fn restore_gateway(&self, gateway: &super::gateway::GatewayController) -> AppResult<AppState> {
        let _guard = self.write_guard().await;
        self.ensure_not_maintenance()?;
        let desired = self.repo.lock().gateway_desired()?;
        if desired.as_deref() == Some("stopped") {
            self.suppress_recovery();
            return self.state();
        }
        self.recovery_suppressed.store(false, Ordering::Release);
        let point = self.repo.lock().restore_point()?;
        let saved = self.repo.lock().versions()?.saved;
        match point {
            Some((version, definitions)) if version <= saved => self.restore_from(gateway, version, &definitions).await?,
            _ => {
                let definitions = self.definitions()?;
                self.apply_definitions(gateway, saved, &definitions, true).await?;
            }
        }
        self.state()
    }

    /// 订阅网关意外退出并按 1s/2s/4s 限次恢复（崩溃监听器）。
    pub fn spawn_recovery_listener(self: Arc<Self>, gateway: Arc<super::gateway::GatewayController>) {
        let mut exit = gateway.subscribe_exit();
        tokio::spawn(async move {
            while exit.changed().await.is_ok() {
                self.handle_gateway_crash(&gateway).await;
            }
        });
    }

    /// 处理一次意外退出信号（崩溃恢复处理）。
    async fn handle_gateway_crash(self: &Arc<Self>, gateway: &Arc<super::gateway::GatewayController>) {
        if self.is_maintenance() || self.recovery_suppressed.load(Ordering::Acquire) { return; }
        if self.repo.lock().gateway_desired().ok().flatten().as_deref() == Some("stopped") { return; }
        let state = gateway.status().state;
        if state == "running" || state == "starting" { return; }
        let attempt = {
            let mut attempts = self.recovery_attempts.lock();
            if *attempts >= 3 { return; }
            *attempts += 1;
            *attempts
        };
        let service = self.clone();
        let gateway = gateway.clone();
        tokio::spawn(async move {
            tokio::time::sleep(service.recovery_delay * 2u32.pow(attempt as u32 - 1)).await;
            let _guard = service.write_guard().await;
            if service.is_maintenance() || service.recovery_suppressed.load(Ordering::Acquire) { return; }
            let state = gateway.status().state;
            if state == "running" || state == "starting" { return; }
            let Some((version, definitions)) = service.repo.lock().restore_point().ok().flatten() else { return; };
            let _ = service.restore_from(&gateway, version, &definitions).await;
        });
    }

    /// 仅清理当前定义和恢复点均未引用的凭据。
    pub fn cleanup_credential(&self, reference: &str) {
        let result = (|| -> AppResult<()> {
            let repo = self.repo.lock();
            let current = repo.definitions()?;
            let restore = repo.restore_point()?;
            if current.providers.iter().any(|p| p.credential_ref.as_deref() == Some(reference))
                || restore.as_ref().is_some_and(|(_, d)| d.providers.iter().any(|p| p.credential_ref.as_deref() == Some(reference))) {
                return Ok(());
            }
            repo.connection().execute("DELETE FROM credentials WHERE reference = ?", [reference]).map_err(|_| AppError::CredentialStoreUnavailable)?;
            Ok(())
        })();
        if result.is_err() { self.record_error("无法安全清理旧凭据，旧凭据已保留"); }
    }

    /// 已应用版本
    pub fn applied_version(&self) -> Option<u64> {
        *self.applied.lock()
    }

    /// 从指定版本的定义构建网关快照并解析凭据。
    pub fn snapshot(&self, version: u64, definitions: &Definitions) -> AppResult<super::models::RuntimeSnapshot> {
        let credentials = &self.credentials;
        build_snapshot(definitions, version, &self.token, |provider_id| {
            let provider = definitions.providers.iter().find(|p| p.id == provider_id).ok_or(AppError::NotFound)?;
            match &provider.credential_ref {
                Some(reference) => credentials.get(reference)?.ok_or(AppError::CredentialsMissing),
                None => Ok(super::models::CredentialBundle { api_key: String::new(), headers: Default::default() }),
            }
        })
    }

    /// 读取定义（供网关启动/投影）
    pub fn definitions(&self) -> AppResult<Definitions> {
        self.repo.lock().definitions()
    }

    /// 读取版本三态
    pub fn versions(&self) -> AppResult<Versions> {
        self.repo.lock().versions()
    }

    /// 门禁须在取得写队列后再次检查，避免排队中的写入越过安装。
    pub fn ensure_not_maintenance(&self) -> AppResult<()> {
        if self.is_maintenance() { Err(AppError::OperationFailed) } else { Ok(()) }
    }

    /// 只读维护状态供托盘展示。
    pub fn is_maintenance(&self) -> bool {
        self.maintenance.load(Ordering::Acquire)
    }

    /// 普通退出复用维护门禁，但不修改持久化的网关期望状态。
    pub fn begin_quit(&self) -> AppResult<()> {
        self.maintenance.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire).map_err(|_| AppError::OperationFailed)?;
        self.suppress_recovery();
        Ok(())
    }

    /// 安装准备集中持有队列与恢复快照；门禁先置位，排队写入取得队列后会拒绝。
    pub async fn prepare_update(&self, gateway: &super::gateway::GatewayController) -> AppResult<UpdatePreparation<'_>> {
        self.maintenance.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire).map_err(|_| AppError::OperationFailed)?;
        let mut preparation = UpdatePreparation {
            service: self,
            _write: None,
            recovery_suppressed: self.recovery_suppressed.load(Ordering::Acquire),
            snapshot: None,
        };
        preparation._write = Some(self.write_guard().await);
        preparation.recovery_suppressed = self.recovery_suppressed.swap(true, Ordering::AcqRel);
        if gateway.status().state == "running" {
            let (version, definitions) = self.repo.lock().restore_point()?.ok_or(AppError::OperationFailed)?;
            preparation.snapshot = Some(self.snapshot(version, &definitions)?);
        }
        if let Err(error) = gateway.stop().await {
            let _ = preparation.rollback(gateway).await;
            return Err(error);
        }
        self.publish_gateway_configuration(gateway.status(), None);
        Ok(preparation)
    }

    /// 写串行队列守卫（命令层持有它包裹写事务）
    pub async fn write_guard(&self) -> tokio::sync::MutexGuard<'_, ()> {
        self.tail.lock().await
    }

    /// 发布配置变更事件，保留本次操作的清理警告。
    pub fn finish_mutation(&self) {
        self.publisher.config_mutated();
    }

    /// 清除上次操作的清理警告。
    pub fn clear_warning(&self) {
        *self.last_error.lock() = None;
    }

    /// 刷新网关应用回执及其脱敏错误。
    pub fn publish_gateway_configuration(&self, status: GatewayStatus, error: Option<String>) {
        *self.configuration_error.lock() = error;
        self.update_gateway(status);
    }

    /// 记录凭据清理等非网关错误。
    pub fn record_error(&self, message: impl Into<String>) {
        *self.last_error.lock() = Some(message.into());
    }

    pub fn repository(&self) -> &Arc<Mutex<Repository>> {
        &self.repo
    }

    pub fn credentials(&self) -> &Arc<CredentialStore> {
        &self.credentials
    }

    pub fn targets(&self) -> &Arc<Mutex<TargetManager>> {
        &self.targets
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::{gateway::GatewayController, models::CredentialBundle};
    use std::sync::atomic::{AtomicUsize, Ordering};

    /// 记录配置及网关事件的隔离发布器。
    #[derive(Default)]
    struct TestPublisher {
        gateway_events: AtomicUsize,
    }
    impl StatePublisher for TestPublisher {
        fn gateway_changed(&self, _: &GatewayStatus) {
            self.gateway_events.fetch_add(1, Ordering::Relaxed);
        }
        fn config_mutated(&self) {}
    }

    /// 应用失败保留旧恢复点和凭据，重试成功后清理旧凭据。
    #[tokio::test]
    async fn failed_apply_keeps_restore_point_and_credentials() {
        let repo = Arc::new(Mutex::new(Repository::open(std::path::Path::new(":memory:")).unwrap()));
        let credentials = Arc::new(CredentialStore::new(repo.clone()));
        let publisher = Arc::new(TestPublisher::default());
        let service = ManagementService::new(repo.clone(), credentials.clone(), Arc::new(Mutex::new(TargetManager::new(repo.clone(), "mock-token".into(), "test".into(), "fixture-only".into(), 0))), publisher.clone(), "test".into(), "fixture-only".into(), "mock-token".into(), 0);
        let gateway = GatewayController::new(0);
        let mut definitions: Definitions = serde_json::from_value(serde_json::json!({"providers":[{
            "id":"p", "code":"mock", "name":"Mock", "endpoint":"http://127.0.0.1:1", "protocol":"chat", "enabled":true,
            "credentialRef":"first", "headerNames":[], "hasCredentials":true
        }], "routes":[]})).unwrap();
        let bundle = CredentialBundle { api_key: "fixture-key".into(), headers: Default::default() };
        credentials.set("first", &bundle).unwrap();
        let _write = service.write_guard().await;
        let first_version = repo.lock().replace_definitions(&definitions).unwrap();
        service.apply_definitions(&gateway, first_version, &definitions, true).await.unwrap();
        definitions.providers[0].credential_ref = Some("second".into());
        let second_version = repo.lock().replace_definitions(&definitions).unwrap();
        service.cleanup_credential("first");
        assert!(matches!(service.apply_definitions(&gateway, second_version, &definitions, false).await, Err(AppError::CredentialsMissing)));
        let state = service.state().unwrap();
        assert_eq!((state.versions.saved, state.versions.applied, state.versions.synced), (second_version, Some(first_version), None));
        assert_eq!(state.gateway.version, Some(first_version));
        assert!(state.gateway.configuration_error.is_some());
        assert_eq!(repo.lock().restore_point().unwrap().unwrap().0, first_version);
        assert!(credentials.get("first").unwrap().is_some());
        credentials.set("second", &bundle).unwrap();
        service.apply_definitions(&gateway, second_version, &definitions, false).await.unwrap();
        assert_eq!(repo.lock().restore_point().unwrap().unwrap().0, second_version);
        assert!(credentials.get("first").unwrap().is_none());
        assert!(service.gateway_status().configuration_error.is_none());
        assert!(publisher.gateway_events.load(Ordering::Relaxed) >= 3);
        assert!(!serde_json::to_string(&service.state().unwrap()).unwrap().contains("fixture-key"));
        assert!(!serde_json::to_string(&repo.lock().restore_point().unwrap()).unwrap().contains("fixture-key"));
        gateway.stop().await.unwrap();
    }

    /// 构造隔离服务（恢复夹具）。
    fn recovery_fixture() -> (Arc<ManagementService>, Arc<Mutex<Repository>>, Arc<GatewayController>) {
        let repo = Arc::new(Mutex::new(Repository::open(std::path::Path::new(":memory:")).unwrap()));
        let service = Arc::new(ManagementService::new(
            repo.clone(),
            Arc::new(CredentialStore::new(repo.clone())),
            Arc::new(Mutex::new(TargetManager::new(repo.clone(), "mock-token".into(), "test".into(), "fixture-only".into(), 0))),
            Arc::new(TestPublisher::default()),
            "test".into(),
            "fixture-only".into(),
            "mock-token".into(),
            0,
        ).with_recovery_delay(Duration::from_millis(8)));
        let gateway = Arc::new(GatewayController::new_with_grace(0, Duration::from_millis(50)));
        (service, repo, gateway)
    }

    /// 构造无凭据定义（恢复夹具定义）。
    fn fixture_definitions(name: &str) -> Definitions {
        serde_json::from_value(serde_json::json!({"providers":[{
            "id":"p", "code":"mock", "name":"Mock", "endpoint":"http://127.0.0.1:1", "protocol":"chat", "enabled":true,
            "credentialRef":null, "headerNames":[], "hasCredentials":false
        }], "routes":[{ "id":"r", "providerId":"p", "alias":"mock/chat", "modelCode":"chat",
            "upstreamModelId":"upstream", "name":name, "enabled":true,
            "capabilities":{"contextWindow":null,"maxOutputTokens":null,"inputModalities":["text"],"outputModalities":["text"],"tools":false,"reasoning":false,"reasoningEfforts":[],"canDisableReasoning":false}, "capabilitySources":null }]})).unwrap()
    }

    /// 等待网关进入运行态（恢复等待）。
    async fn wait_running(gateway: &GatewayController, version: u64) {
        tokio::time::timeout(Duration::from_secs(2), async {
            loop {
                let status = gateway.status();
                if status.state == "running" && status.version == Some(version) { return; }
                tokio::time::sleep(Duration::from_millis(4)).await;
            }
        }).await.expect("gateway recovered in time");
    }

    /// 启动恢复使用恢复点版本，不覆盖为更高保存版本。
    #[tokio::test]
    async fn restore_uses_restore_point_over_newer_saved_definitions() {
        let (service, repo, gateway) = recovery_fixture();
        let first = fixture_definitions("first");
        let version = repo.lock().replace_definitions(&first).unwrap();
        service.apply_definitions(&gateway, version, &first, true).await.unwrap();
        gateway.stop().await.unwrap();
        let second = fixture_definitions("second");
        repo.lock().replace_definitions(&second).unwrap();
        let state = service.restore_gateway(&gateway).await.unwrap();
        assert_eq!(state.versions.saved, version + 1);
        assert_eq!(state.versions.applied, Some(version));
        assert_eq!(state.gateway.version, Some(version));
        // 恢复成功后内核副本必须反映控制器真实状态，前端 get_state 不能读到旧状态。
        assert_eq!(service.gateway_status().state, "running");
        assert_eq!(repo.lock().restore_point().unwrap().unwrap().0, version);
        gateway.stop().await.unwrap();
    }

    /// 安装回滚只使用原运行恢复点，不把较新保存配置当成恢复配置。
    #[tokio::test]
    async fn update_rollback_restores_running_point_and_releases_gate() {
        let (service, repo, gateway) = recovery_fixture();
        let first = fixture_definitions("first");
        let version = repo.lock().replace_definitions(&first).unwrap();
        service.apply_definitions(&gateway, version, &first, true).await.unwrap();
        let desired = repo.lock().gateway_desired().unwrap();
        repo.lock().replace_definitions(&fixture_definitions("newer")).unwrap();
        let preparation = service.prepare_update(&gateway).await.unwrap();
        assert_eq!(gateway.status().state, "stopped");
        assert!(service.ensure_not_maintenance().is_err());
        assert!(service.begin_quit().is_err());
        assert!(service.recovery_suppressed.load(Ordering::Acquire));
        assert_eq!(repo.lock().gateway_desired().unwrap(), desired);
        preparation.rollback(&gateway).await.unwrap();
        assert_eq!(gateway.status().version, Some(version));
        assert_eq!(service.state().unwrap().versions.saved, version + 1);
        drop(preparation);
        assert!(service.ensure_not_maintenance().is_ok());
        assert!(!service.recovery_suppressed.load(Ordering::Acquire));
        gateway.stop().await.unwrap();
    }

    /// 主动停止的网关安装失败不自启动，且保留原抑制标志。
    #[tokio::test]
    async fn update_rollback_preserves_stopped_gateway_and_recovery_policy() {
        let (service, repo, gateway) = recovery_fixture();
        repo.lock().set_gateway_desired(Some("stopped")).unwrap();
        service.suppress_recovery();
        let preparation = service.prepare_update(&gateway).await.unwrap();
        preparation.rollback(&gateway).await.unwrap();
        drop(preparation);
        assert_eq!(gateway.status().state, "stopped");
        assert_eq!(repo.lock().gateway_desired().unwrap().as_deref(), Some("stopped"));
        assert!(service.recovery_suppressed.load(Ordering::Acquire));
        assert!(service.ensure_not_maintenance().is_ok());
    }

    /// 回滚恢复失败必须发布真实停止态与警告，并释放维护门禁供手动恢复。
    #[tokio::test]
    async fn failed_update_rollback_reports_reality_and_releases_gate() {
        let (service, repo, _) = recovery_fixture();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        let gateway = GatewayController::new_with_grace(port, Duration::from_millis(15));
        let definitions = fixture_definitions("first");
        let version = repo.lock().replace_definitions(&definitions).unwrap();
        service.apply_definitions(&gateway, version, &definitions, true).await.unwrap();
        let preparation = service.prepare_update(&gateway).await.unwrap();
        let occupied = tokio::net::TcpListener::bind(("127.0.0.1", port)).await.unwrap();
        assert!(preparation.rollback(&gateway).await.is_err());
        drop(preparation);
        assert!(service.ensure_not_maintenance().is_ok());
        let state = service.state().unwrap();
        assert_eq!(state.gateway.state, "stopped");
        assert!(state.gateway.configuration_error.is_some());
        assert!(state.last_error.is_some());
        assert!(!service.recovery_suppressed.load(Ordering::Acquire));
        drop(occupied);
    }

    /// 已排队的业务写入必须在取得队列后再次检查维护门禁。
    #[tokio::test]
    async fn queued_write_rechecks_gate_and_quit_excludes_install() {
        let (service, _, gateway) = recovery_fixture();
        let initial = service.write_guard().await;
        let other = service.clone();
        let (ready, wait_ready) = tokio::sync::oneshot::channel();
        let queued = tokio::spawn(async move {
            other.ensure_not_maintenance().unwrap();
            let _ = ready.send(());
            let _write = other.write_guard().await;
            other.ensure_not_maintenance()
        });
        wait_ready.await.unwrap();
        // 手动轮询准备 future 一次，让它置门禁并阻塞在已有写队列上。
        let prepare = service.prepare_update(&gateway);
        tokio::pin!(prepare);
        assert!(futures::poll!(&mut prepare).is_pending());
        assert!(service.ensure_not_maintenance().is_err());
        drop(initial);
        assert!(queued.await.unwrap().is_err());
        let preparation = prepare.await.unwrap();
        assert!(service.tail.try_lock().is_err());
        drop(preparation);
        assert!(service.ensure_not_maintenance().is_ok());
        service.begin_quit().unwrap();
        assert!(service.prepare_update(&gateway).await.is_err());
        assert!(service.ensure_not_maintenance().is_err());
    }

    /// 用户停止后启动服务不自动拉起网关。
    #[tokio::test]
    async fn restore_respects_stopped_desire() {
        let (service, repo, gateway) = recovery_fixture();
        let definitions = fixture_definitions("first");
        let version = repo.lock().replace_definitions(&definitions).unwrap();
        service.apply_definitions(&gateway, version, &definitions, true).await.unwrap();
        gateway.stop().await.unwrap();
        service.repository().lock().set_gateway_desired(Some("stopped")).unwrap();
        service.restore_gateway(&gateway).await.unwrap();
        assert_eq!(gateway.status().state, "stopped");
        assert!(service.recovery_suppressed.load(Ordering::Acquire));
    }

    /// 意外退出按恢复点限次恢复，显式启动重置计数。
    #[tokio::test]
    async fn crash_recovery_is_limited_and_reset_by_explicit_start() {
        let (service, repo, gateway) = recovery_fixture();
        let definitions = fixture_definitions("first");
        let version = repo.lock().replace_definitions(&definitions).unwrap();
        service.apply_definitions(&gateway, version, &definitions, true).await.unwrap();
        gateway.stop().await.unwrap();
        service.clone().spawn_recovery_listener(gateway.clone());
        for _ in 0..3 {
            gateway.signal_unexpected_exit();
            wait_running(&gateway, version).await;
            gateway.stop().await.unwrap();
        }
        assert_eq!(*service.recovery_attempts.lock(), 3);
        gateway.signal_unexpected_exit();
        tokio::time::sleep(Duration::from_millis(60)).await;
        assert_eq!(gateway.status().state, "error");
        assert_eq!(*service.recovery_attempts.lock(), 3);
        service.reset_recovery();
        gateway.signal_unexpected_exit();
        wait_running(&gateway, version).await;
        assert_eq!(*service.recovery_attempts.lock(), 1);
        gateway.stop().await.unwrap();
    }
}
