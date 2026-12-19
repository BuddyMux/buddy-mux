//! Rust 独占更新会话；下载与安装分离，不向 WebView 暴露更新器权限或地址。
use crate::core::{gateway::GatewayController, service::ManagementService};
use base64::{engine::general_purpose::STANDARD, Engine};
use parking_lot::Mutex;
use serde::Serialize;
use std::{sync::Arc, time::Duration};
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::{Update, UpdaterExt};

const ENDPOINT: &str = "https://github.com/BuddyMux/buddy-mux/releases/latest/download/latest.json";
const AUTOMATIC_CHECK_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
pub const STATE_EVENT: &str = "update://state";
pub const OPEN_EVENT: &str = "update://open";

/// 更新状态合同；修订号用于丢弃事件与命令回执的旧帧。
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateState {
    pub revision: u64,
    pub current_version: String,
    pub phase: String,
    pub version: Option<String>,
    pub notes: Option<String>,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub message: Option<String>,
    /// 当前候选可供下载或重试下载。
    pub can_download: bool,
    /// 已验签更新包可供安装或重试安装。
    pub can_install: bool,
}

impl UpdateState {
    fn new(reason: Option<String>) -> Self {
        Self {
            revision: 0,
            current_version: env!("CARGO_PKG_VERSION").into(),
            phase: if reason.is_some() { "disabled" } else { "idle" }.into(),
            version: None,
            notes: None,
            downloaded_bytes: 0,
            total_bytes: None,
            message: reason,
            can_download: false,
            can_install: false,
        }
    }
}

/// phase 与会话资源共同决定下一步命令可用态。
fn action_availability(phase: &str, has_candidate: bool, has_bytes: bool) -> (bool, bool) {
    let can_download = matches!(phase, "available" | "error") && has_candidate && !has_bytes;
    let can_install = matches!(phase, "ready" | "error") && has_candidate && has_bytes;
    (can_download, can_install)
}

impl Session {
    /// 根据phase与实际会话资源派生命令门禁，供状态查询与推送共用。
    fn public_state(&self) -> UpdateState {
        let mut state = self.state.clone();
        (state.can_download, state.can_install) =
            action_availability(&state.phase, self.candidate.is_some(), self.bytes.is_some());
        state
    }
}

/// 会话包仅保存在内存；官方库下载验签完成后才登记。
struct Session {
    state: UpdateState,
    candidate: Option<Update>,
    bytes: Option<Arc<Vec<u8>>>,
}

/// 唯一异步操作锁拒绝并发，不排队执行过期的用户确认。
pub struct UpdateCoordinator {
    session: Mutex<Session>,
    operation: tokio::sync::Mutex<()>,
    disabled_reason: Option<String>,
}

fn command_error(message: &str) -> String {
    serde_json::json!({"code":"UPDATE_UNAVAILABLE", "message":message}).to_string()
}

/// 只接受 Tauri 标准 minisign 公钥编码：外层文本 base64，内层 Ed + 8 字节 ID + 32 字节 key。
fn valid_pubkey(key: &str) -> bool {
    let Ok(decoded) = STANDARD.decode(key.trim()) else {
        return false;
    };
    let Ok(text) = std::str::from_utf8(&decoded) else {
        return false;
    };
    let mut lines = text.lines();
    if !lines
        .next()
        .is_some_and(|line| line.starts_with("untrusted comment: "))
    {
        return false;
    }
    let Some(encoded) = lines.next() else {
        return false;
    };
    let Ok(bytes) = STANDARD.decode(encoded.trim()) else {
        return false;
    };
    bytes.len() == 42 && &bytes[..2] == b"Ed" && lines.all(|line| line.trim().is_empty())
}

fn disabled_reason(debug: bool, identifier: &str, supported: bool, key: &str) -> Option<String> {
    if debug || identifier != "com.buddymux.desktop" {
        Some("开发构建已禁用更新网络访问与安装".into())
    } else if !supported {
        Some("当前平台不支持自动更新，请手动安装正式发行版".into())
    } else if !valid_pubkey(key) {
        Some("尚未配置有效的更新签名公钥，自动更新已关闭".into())
    } else {
        None
    }
}

/// 远端清单只允许指定仓库的版本化下载地址；后续 Github 资产跳转由官方库处理。
fn valid_download_url(url: &reqwest::Url) -> bool {
    if url.scheme() != "https"
        || url.host_str() != Some("github.com")
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return false;
    }
    let Some(parts) = url.path_segments().map(|parts| parts.collect::<Vec<_>>()) else {
        return false;
    };
    parts.len() == 6
        && parts[..4] == ["BuddyMux", "buddy-mux", "releases", "download"]
        && parts[4].starts_with('v')
        && parts[4].len() > 1
        && parts[4]
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".-_".contains(&b))
        && !parts[5].is_empty()
        && !parts[5].contains('%')
}

/// 发布说明只作为有界纯文本展示，不保留控制字符或 HTML 标签。
fn plain_notes(notes: Option<&str>) -> Option<String> {
    notes.map(|notes| {
        let mut in_tag = false;
        notes
            .chars()
            .filter(|&c| {
                if c == '<' {
                    in_tag = true;
                    return false;
                }
                if c == '>' {
                    in_tag = false;
                    return false;
                }
                !in_tag && (!c.is_control() || matches!(c, '\n' | '\t'))
            })
            .take(8000)
            .collect()
    })
}

impl UpdateCoordinator {
    pub fn new(app: &AppHandle) -> Self {
        let key = app
            .config()
            .plugins
            .0
            .get("updater")
            .and_then(|config| config.get("pubkey"))
            .and_then(|key| key.as_str())
            .unwrap_or_default();
        let supported = cfg!(all(target_os = "macos", target_arch = "aarch64"))
            || cfg!(all(target_os = "windows", target_arch = "x86_64"));
        let reason = disabled_reason(
            cfg!(debug_assertions),
            &app.config().identifier,
            supported,
            key,
        );
        Self {
            session: Mutex::new(Session {
                state: UpdateState::new(reason.clone()),
                candidate: None,
                bytes: None,
            }),
            operation: tokio::sync::Mutex::new(()),
            disabled_reason: reason,
        }
    }

    pub fn state(&self) -> UpdateState {
        self.session.lock().public_state()
    }

    /// 每一帧统一递增修订号，事件与回执共享同一状态来源。
    fn mutate(&self, mutate: impl FnOnce(&mut Session)) -> UpdateState {
        let mut session = self.session.lock();
        mutate(&mut session);
        session.state.revision += 1;
        session.public_state()
    }

    /// 先释放会话锁再发事件、刷新托盘，避免托盘读状态时递归持锁。
    fn change(&self, app: &AppHandle, mutate: impl FnOnce(&mut Session)) -> UpdateState {
        let state = self.mutate(mutate);
        if state.phase == "error" {
            use crate::diagnostics::{record, Event}; // 记录失败阶段，不传入消息或更新地址
            let failure = match (state.can_install, state.can_download) { // 更新失败环节
                (true, _) => Event::InstallFailed,
                (_, true) => Event::DownloadFailed,
                _ => Event::CheckFailed,
            };
            record(failure, None);
        }
        let _ = app.emit(STATE_EVENT, &state);
        crate::tray::refresh_tray(app);
        state
    }

    fn ensure_enabled(&self) -> Result<(), String> {
        match &self.disabled_reason {
            Some(reason) => Err(command_error(reason)),
            None => Ok(()),
        }
    }

    fn failure(&self, app: &AppHandle, message: &str) -> UpdateState {
        self.change(app, |session| {
            session.state.phase = "error".into();
            session.state.message = Some(message.into());
        })
    }

    /// 已下载会话包括安装错误后的重试包，检查不能覆盖它。
    fn ensure_checkable(&self) -> Result<(), String> {
        let session = self.session.lock();
        if session.bytes.is_some()
            || matches!(
                session.state.phase.as_str(),
                "ready" | "downloading" | "installing"
            )
        {
            Err(command_error("已保留下载会话，请先完成安装"))
        } else {
            Ok(())
        }
    }

    pub async fn check(&self, app: &AppHandle) -> Result<UpdateState, String> {
        self.ensure_enabled()?;
        let _operation = self
            .operation
            .try_lock()
            .map_err(|_| command_error("更新操作正在进行，请稍后再试"))?;
        self.ensure_checkable()?;
        self.change(app, |session| {
            session.state.phase = "checking".into();
            session.state.message = None;
        });
        let result = async {
            let endpoint = reqwest::Url::parse(ENDPOINT).map_err(|_| ())?;
            let updater = app
                .updater_builder()
                .endpoints(vec![endpoint])
                .map_err(|_| ())?
                .timeout(Duration::from_secs(30))
                .restart_after_install(true)
                .build()
                .map_err(|_| ())?;
            updater.check().await.map_err(|_| ())
        };
        match tokio::time::timeout(Duration::from_secs(45), result).await {
            Ok(Ok(Some(update)))
                if valid_download_url(&update.download_url) && update.version.len() <= 128 =>
            {
                Ok(self.change(app, |session| {
                    session.state.phase = "available".into();
                    session.state.version = Some(update.version.clone());
                    session.state.notes = plain_notes(update.body.as_deref());
                    session.state.downloaded_bytes = 0;
                    session.state.total_bytes = None;
                    session.candidate = Some(update);
                }))
            }
            Ok(Ok(None)) => Ok(self.change(app, |session| {
                session.state.phase = "upToDate".into();
                session.state.version = None;
                session.state.notes = None;
                session.state.downloaded_bytes = 0;
                session.state.total_bytes = None;
                session.candidate = None;
            })),
            _ => Ok(self.failure(app, "检查更新失败，请稍后重试")),
        }
    }

    pub async fn download(&self, app: &AppHandle, version: &str) -> Result<UpdateState, String> {
        self.ensure_enabled()?;
        let _operation = self
            .operation
            .try_lock()
            .map_err(|_| command_error("更新操作正在进行，请稍后再试"))?;
        let mut update = {
            let session = self.session.lock();
            session
                .candidate
                .as_ref()
                .filter(|update| update.version == version)
                .cloned()
                .ok_or_else(|| command_error("更新候选已变化，请重新检查"))?
        };
        if self.session.lock().bytes.is_some() {
            return Ok(self.state());
        }
        // 检查请求用短时限，安装包下载独立使用有界的较长时限。
        update.timeout = Some(Duration::from_secs(15 * 60));
        self.change(app, |session| {
            session.state.phase = "downloading".into();
            session.state.downloaded_bytes = 0;
            session.state.total_bytes = None;
            session.state.message = None;
            session.bytes = None;
        });
        let result = tokio::time::timeout(
            Duration::from_secs(15 * 60),
            update.download(
                |chunk, total| {
                    self.change(app, |session| {
                        session.state.downloaded_bytes =
                            session.state.downloaded_bytes.saturating_add(chunk as u64);
                        session.state.total_bytes = total;
                    });
                },
                || {},
            ),
        )
        .await;
        match result {
            Ok(Ok(bytes)) => Ok(self.change(app, |session| {
                session.state.phase = "ready".into();
                session.state.downloaded_bytes = bytes.len() as u64;
                session.bytes = Some(Arc::new(bytes));
            })),
            _ => Ok(self.change(app, |session| {
                session.state.phase = "error".into();
                session.state.downloaded_bytes = 0;
                session.state.total_bytes = None;
                session.state.message = Some("下载或签名验证失败，网关未受影响，可重试下载".into());
                session.bytes = None;
            })),
        }
    }

    pub async fn install(
        &self,
        app: &AppHandle,
        version: &str,
        service: &ManagementService,
        gateway: &GatewayController,
    ) -> Result<UpdateState, String> {
        self.ensure_enabled()?;
        let _operation = self
            .operation
            .try_lock()
            .map_err(|_| command_error("更新操作正在进行，请稍后再试"))?;
        let (update, bytes) = {
            let session = self.session.lock();
            let update = session
                .candidate
                .as_ref()
                .filter(|update| update.version == version)
                .ok_or_else(|| command_error("更新候选已变化，请重新检查"))?;
            let bytes = session
                .bytes
                .clone()
                .ok_or_else(|| command_error("请先下载并验证更新"))?;
            (update.clone(), bytes)
        };
        let preparation = match service.prepare_update(gateway).await {
            Ok(preparation) => preparation,
            Err(_) => {
                return Ok(self.failure(
                    app,
                    "无法排空网关或准备更新；原网关状态已保留，更新包仍在本机，可稍后重试安装",
                ));
            }
        };
        self.change(app, |session| {
            session.state.phase = "installing".into();
            session.state.message = None;
        });
        // 安装接口是同步磁盘操作；官方 install 会再次验签，Windows 成功时自行退出。
        let installed =
            tauri::async_runtime::spawn_blocking(move || update.install(bytes.as_slice())).await;
        if matches!(installed, Ok(Ok(()))) {
            app.restart();
        }
        let restored = preparation.rollback(gateway).await.is_ok();
        drop(preparation);
        Ok(self.failure(
            app,
            if restored {
                "安装失败，已恢复原网关状态，可重试安装"
            } else {
                "安装失败且原网关恢复失败，请检查网关状态；更新包已保留"
            },
        ))
    }

    /// 正式受信构建低频检查，不与业务状态轮询耦合。
    pub fn spawn_automatic(self: Arc<Self>, app: AppHandle) {
        if self.disabled_reason.is_some() {
            return;
        }
        tauri::async_runtime::spawn(async move {
            let mut schedule = automatic_schedule(); // 进程独立的检查时钟
            loop {
                schedule.tick().await;
                let _ = self.check(&app).await;
            }
        });
    }
}

/// 自动检查时钟：进程启动立即触发，休眠后不连续补发错过的检查。
fn automatic_schedule() -> tokio::time::Interval {
    let mut schedule = tokio::time::interval(AUTOMATIC_CHECK_INTERVAL); // 更新检查周期
    schedule.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    schedule
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 两次独立启动均立即检查，常驻进程不会紧接着重复检查。
    #[tokio::test]
    async fn each_launch_checks_immediately_then_every_six_hours() {
        use futures::FutureExt;
        for _ in 0..2 {
            let mut clock = automatic_schedule(); // 独立进程的检查时钟
            assert_eq!(clock.period(), Duration::from_secs(21600));
            tokio::time::timeout(Duration::from_secs(1), clock.tick()).await.unwrap();
            assert!(clock.tick().now_or_never().is_none());
        }
    }

    #[test]
    fn disabled_without_trust_or_in_development() {
        assert!(disabled_reason(false, "com.buddymux.desktop", true, "").is_some());
        assert!(disabled_reason(true, "com.buddymux.desktop", true, "").is_some());
        assert!(disabled_reason(false, "com.buddymux.dev", true, "").is_some());
        assert!(!valid_pubkey(
            &STANDARD.encode("untrusted comment: fixture\nnot-a-key")
        ));
        let mut bytes = vec![0; 42];
        bytes[..2].copy_from_slice(b"Ed");
        let key = STANDARD.encode(format!(
            "untrusted comment: fixture\n{}",
            STANDARD.encode(bytes)
        ));
        assert!(valid_pubkey(&key));
        assert!(disabled_reason(false, "com.buddymux.desktop", false, &key).is_some());
        assert!(disabled_reason(false, "com.buddymux.desktop", true, &key).is_none());
    }

    #[test]
    fn release_urls_are_repo_scoped_and_https() {
        for url in [
            "http://github.com/BuddyMux/buddy-mux/releases/download/v0.3.0/app.tar.gz",
            "https://example.com/BuddyMux/buddy-mux/releases/download/v0.3.0/app.tar.gz",
            "https://github.com/evil/buddy-mux/releases/download/v0.3.0/app.tar.gz",
            "https://github.com/BuddyMux/buddy-mux/releases/latest/download/app.tar.gz",
            "https://github.com/BuddyMux/buddy-mux/releases/download/v0.3.0/app.tar.gz?token=x",
        ] {
            assert!(!valid_download_url(&reqwest::Url::parse(url).unwrap()));
        }
        assert!(valid_download_url(&reqwest::Url::parse("https://github.com/BuddyMux/buddy-mux/releases/download/v0.3.0/BuddyMux.app.tar.gz").unwrap()));
    }

    #[tokio::test]
    async fn operation_mutex_rejects_concurrency_and_releases() {
        let coordinator = UpdateCoordinator {
            session: Mutex::new(Session {
                state: UpdateState::new(None),
                candidate: None,
                bytes: None,
            }),
            operation: tokio::sync::Mutex::new(()),
            disabled_reason: None,
        };
        let guard = coordinator.operation.try_lock().unwrap();
        assert!(coordinator.operation.try_lock().is_err());
        drop(guard);
        assert!(coordinator.operation.try_lock().is_ok());
        assert_eq!(action_availability("disabled", true, false), (false, false));
        assert_eq!(action_availability("idle", true, false), (false, false));
        assert_eq!(action_availability("checking", true, false), (false, false));
        assert_eq!(action_availability("upToDate", true, false), (false, false));
        assert_eq!(action_availability("available", true, false), (true, false));
        assert_eq!(
            action_availability("downloading", true, false),
            (false, false)
        );
        assert_eq!(action_availability("ready", true, true), (false, true));
        assert_eq!(
            action_availability("installing", true, true),
            (false, false)
        );
        assert_eq!(action_availability("error", true, false), (true, false));
        assert_eq!(action_availability("error", true, true), (false, true));
        assert_eq!(action_availability("error", false, false), (false, false));

        let before = coordinator.state().revision;
        coordinator.mutate(|session| session.state.phase = "error".into());
        assert!(coordinator.state().revision > before);
        assert_eq!(coordinator.state().can_download, false);
        assert_eq!(coordinator.state().can_install, false);
    }

    #[test]
    fn notes_are_bounded_plain_text_and_contract_is_camel_case() {
        assert_eq!(
            plain_notes(Some("<script>hi</script>\0\ntext")).unwrap(),
            "hi\ntext"
        );
        assert_eq!(plain_notes(Some(&"x".repeat(9000))).unwrap().len(), 8000);
        let state = serde_json::to_value(UpdateState::new(None)).unwrap();
        assert_eq!(state["phase"], "idle");
        assert!(state.get("currentVersion").is_some());
        assert_eq!(state["revision"], 0);
    }
}
