//! IPC 命令层（#[tauri::command] 全集，对齐旧 HTTP 路由）。
//! 异步命令先提取所有权上下文；写队列锁覆盖保存与网关回执，仓储锁不跨 await。
use crate::core::errors::{AppError, AppResult};
use crate::core::gateway::GatewayController;
use crate::core::models::{
    AppState, Capabilities, CapabilitySource, CredentialBundle, Definitions, ModelRoute, Provider, ProviderInput, ProviderProtocol, ProviderUpdate, RouteInput, RoutePatch,
};
use crate::core::service::ManagementService;
use crate::state::AppRuntime;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;

/// 导出经过二次校验的本机诊断记录；不接收路径或过滤参数。
#[tauri::command]
pub async fn export_diagnostics() -> CmdResult<String> {
    match tauri::async_runtime::spawn_blocking(crate::diagnostics::export).await {
        Ok(Ok(text)) => Ok(text),
        _ => Err("本机诊断日志不可用".into()),
    }
}

fn to_command_error(error: AppError) -> String {
    crate::diagnostics::record(crate::diagnostics::Event::CommandFailed, Some(&error));
    serde_json::to_string(&error.public()).unwrap_or_else(|_| r#"{"code":"OPERATION_FAILED","message":"操作失败"}"#.into())
}

type CmdResult<T> = Result<T, String>;

/// 网关控制上下文（'static 提取：State 借用不进入 async future）
pub(crate) struct GatewayControl {
    pub service: Arc<ManagementService>,
    pub gateway: Arc<GatewayController>,
}

fn extract_control(state: &State<'_, AppRuntime>) -> GatewayControl {
    let runtime = state.inner();
    GatewayControl { service: runtime.service.clone(), gateway: runtime.gateway.clone() }
}

/// 读取完整状态（状态查询命令）
#[tauri::command]
pub fn get_state(runtime: State<'_, AppRuntime>) -> CmdResult<AppState> {
    runtime.service.state().map_err(to_command_error)
}

/// 读取独立更新会话，不向前端下发更新 URL、公钥或签名。
#[tauri::command]
pub fn get_update_state(runtime: State<'_, AppRuntime>) -> CmdResult<crate::updater::UpdateState> {
    Ok(runtime.updater.state())
}

/// 用户主动检查仅使用 Rust 固定的受信端点。
#[tauri::command]
pub async fn check_update(app: AppHandle, runtime: State<'_, AppRuntime>) -> CmdResult<crate::updater::UpdateState> {
    let updater = runtime.updater.clone();
    updater.check(&app).await
}

/// 版本确认防止用户操作陈旧候选。
#[tauri::command]
pub async fn download_update(app: AppHandle, version: String, runtime: State<'_, AppRuntime>) -> CmdResult<crate::updater::UpdateState> {
    let updater = runtime.updater.clone();
    updater.download(&app, &version).await
}

/// 安装由协调器独占生命周期，失败保留已验签包供重试。
#[tauri::command]
pub async fn install_update(app: AppHandle, version: String, runtime: State<'_, AppRuntime>) -> CmdResult<crate::updater::UpdateState> {
    let updater = runtime.updater.clone();
    let control = extract_control(&runtime);
    updater.install(&app, &version, &control.service, &control.gateway).await
}

/// 读取本机网关 Bearer（令牌查看命令）
#[tauri::command]
pub fn gateway_token(runtime: State<'_, AppRuntime>) -> CmdResult<Value> {
    Ok(json!({ "token": runtime.service.gateway_token() }))
}

/// write_clipboard_text（写入系统剪贴板命令）：text 为完整原值，不记录内容或原始系统错误。
#[tauri::command]
pub async fn write_clipboard_text(text: String) -> CmdResult<()> {
    let result = tauri::async_runtime::spawn_blocking(move || crate::clipboard::write_text(&text)).await; // 系统写入回执
    match result {
        Ok(Ok(())) => Ok(()),
        _ => Err(r#"{"code":"CLIPBOARD_WRITE_FAILED","message":"无法写入系统剪贴板，请重试。"}"#.into()),
    }
}

/// 读取 Provider API Key（密钥回填命令）
#[tauri::command]
pub fn provider_api_key(id: String, runtime: State<'_, AppRuntime>) -> CmdResult<Value> {
    runtime
        .service
        .provider_api_key(&id)
        .map(|api_key| json!({ "apiKey": api_key }))
        .map_err(to_command_error)
}

/// 启动网关（网关启动命令）
#[tauri::command]
pub async fn start_gateway(app: AppHandle, runtime: State<'_, AppRuntime>) -> CmdResult<AppState> {
    let control = extract_control(&runtime);
    start_gateway_inner(&app, &control).await.map_err(to_command_error)
}

pub(crate) async fn start_gateway_inner(app: &AppHandle, control: &GatewayControl) -> AppResult<AppState> {
    control.service.ensure_not_maintenance()?;
    let _guard = control.service.write_guard().await;
    control.service.ensure_not_maintenance()?;
    control.service.reset_recovery();
    control.service.repository().lock().set_gateway_desired(Some("running"))?;
    let version = control.service.versions()?.saved;
    let definitions = control.service.definitions()?;
    control.service.apply_definitions(&control.gateway, version, &definitions, true).await?;
    control.service.finish_mutation();
    crate::tray::refresh_tray(app);
    control.service.state()
}

/// 停止网关（网关停止命令）
#[tauri::command]
pub async fn stop_gateway(app: AppHandle, runtime: State<'_, AppRuntime>) -> CmdResult<AppState> {
    let control = extract_control(&runtime);
    stop_gateway_inner(&app, &control).await.map_err(to_command_error)
}

pub(crate) async fn stop_gateway_inner(app: &AppHandle, control: &GatewayControl) -> AppResult<AppState> {
    control.service.ensure_not_maintenance()?;
    let _guard = control.service.write_guard().await;
    control.service.ensure_not_maintenance()?;
    control.service.repository().lock().set_gateway_desired(Some("stopped"))?;
    control.service.suppress_recovery();
    control.gateway.stop().await?;
    // 停止后同步控制器真实状态：控制器内部停机漂移不经过发布器，漏同步会让前端读到运行中。
    control.service.publish_gateway_configuration(control.gateway.status(), None);
    crate::tray::refresh_tray(app);
    control.service.state()
}

/// 应用网关（网关应用命令）
#[tauri::command]
pub async fn apply_gateway(app: AppHandle, runtime: State<'_, AppRuntime>) -> CmdResult<AppState> {
    let control = extract_control(&runtime);
    control.service.ensure_not_maintenance().map_err(to_command_error)?;
    let _guard = control.service.write_guard().await;
    control.service.ensure_not_maintenance().map_err(to_command_error)?;
    let applied = async {
        let version = control.service.versions()?.saved;
        let definitions = control.service.definitions()?;
        control.service.apply_definitions(&control.gateway, version, &definitions, false).await?;
        control.service.finish_mutation();
        AppResult::Ok(())
    }
    .await;
    crate::tray::refresh_tray(&app);
    applied.and_then(|_| control.service.state()).map_err(to_command_error)
}

/// 退出 BuddyMux（退出编排命令）：停网关（不改期望状态）+ 退出 APP
pub fn quit_all(app: AppHandle) {
    let control = {
        let runtime = app.state::<AppRuntime>();
        {
            let mut quitting = runtime.quitting.lock();
            if *quitting || runtime.service.begin_quit().is_err() {
                return;
            }
            *quitting = true;
        }
        extract_control(&runtime)
    };
    tauri::async_runtime::spawn(async move {
        let _guard = control.service.write_guard().await;
        control.service.suppress_recovery();
        // 退出停网关但不写 gateway_desired：干净退出不改期望状态。
        let _ = control.gateway.stop().await;
        app.exit(0);
    });
}

/// 校验上游配置及凭据输入。
fn validate_provider(input: &ProviderInput) -> AppResult<()> {
    if !valid_code(&input.code) || input.name.trim().is_empty() || input.name.trim().encode_utf16().count() > 512 {
        return Err(AppError::InvalidInput);
    }
    validate_endpoint(&input.endpoint)?;
    if input.api_key.as_ref().is_some_and(|key| key.encode_utf16().count() > 16384 || key.chars().any(|c| c.is_whitespace() || c.is_ascii_control())) {
        return Err(AppError::InvalidInput);
    }
    if let Some(targets) = &input.ua_allowlist {
        if targets.len() > 9 || targets.iter().any(|value| {
            let value = value.trim();
            value.is_empty() || value.len() > 512 || value.chars().any(|c| matches!(c, '\r' | '\n' | '\0'))
        }) {
            return Err(AppError::InvalidInput);
        }
    }
    validate_headers(input.headers.as_ref())
}

/// 校验不含认证、查询和片段的上游基础地址。
fn validate_endpoint(endpoint: &str) -> AppResult<()> {
    let url = reqwest::Url::parse(endpoint).map_err(|_| AppError::InvalidInput)?;
    if endpoint.encode_utf16().count() > 2048 || endpoint.contains(['?', '#']) || !matches!(url.scheme(), "http" | "https") || !url.username().is_empty() || url.password().is_some() {
        return Err(AppError::InvalidInput);
    }
    Ok(())
}

fn valid_code(value: &str) -> bool {
    let bytes = value.as_bytes();
    !bytes.is_empty() && bytes.len() <= 128 && bytes[0].is_ascii_alphanumeric()
        && bytes.iter().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

fn validate_headers(headers: Option<&std::collections::BTreeMap<String, String>>) -> AppResult<()> {
    let forbidden = ["host", "content-length", "connection", "cookie", "set-cookie", "proxy-authorization", "proxy-authenticate", "transfer-encoding", "upgrade", "keep-alive", "te", "trailer", "authorization", "user-agent"];
    let mut names = std::collections::HashSet::new();
    for (name, value) in headers.into_iter().flat_map(|items| items.iter()) {
        if name.is_empty() || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b))
            || forbidden.contains(&name.to_ascii_lowercase().as_str()) || !names.insert(name.to_ascii_lowercase())
            || value.len() > 16384 || value.chars().any(|c| matches!(c, '\r' | '\n' | '\0')) {
            return Err(AppError::InvalidInput);
        }
    }
    Ok(())
}

fn store_provider_credentials(control: &GatewayControl, previous: Option<&Provider>, api_key: Option<String>, headers: Option<std::collections::BTreeMap<String, String>>, provider: &mut Provider) -> AppResult<(Option<String>, Option<(String, CredentialBundle)>)> {
    if api_key.is_none() && headers.is_none() { return Ok((None, None)); }
    let old = match previous.and_then(|p| p.credential_ref.as_deref()).filter(|_| api_key.is_none() || headers.is_none()) {
        Some(reference) => control.service.credentials().get(reference)?.ok_or(AppError::CredentialsMissing)?,
        None => CredentialBundle { api_key: String::new(), headers: Default::default() },
    };
    let bundle = CredentialBundle { api_key: api_key.unwrap_or(old.api_key), headers: headers.unwrap_or(old.headers) };
    if bundle.api_key.is_empty() && bundle.headers.is_empty() {
        provider.credential_ref = None;
        provider.header_names.clear();
        provider.has_credentials = false;
        return Ok((previous.and_then(|p| p.credential_ref.clone()), None));
    }
    let reference = format!("provider:{}", Uuid::new_v4());
    provider.credential_ref = Some(reference.clone());
    provider.header_names = bundle.headers.keys().cloned().collect();
    provider.has_credentials = true;
    Ok((previous.and_then(|p| p.credential_ref.clone()), Some((reference, bundle))))
}

fn persist_mutation(control: &GatewayControl, definitions: &Definitions) -> AppResult<u64> {
    control.service.repository().lock().replace_definitions(definitions)
}

/// 同一事务保存上游定义和凭据变更。
fn persist_provider(control: &GatewayControl, definitions: &Definitions, old_reference: Option<&str>, new_credential: Option<&(String, CredentialBundle)>) -> AppResult<u64> {
    control.service.repository().lock().replace_definitions_with_credentials(definitions, new_credential.map(|(reference, bundle)| (reference.as_str(), bundle)), old_reference)
}

async fn finish_definition_write(app: &AppHandle, control: &GatewayControl, version: u64, definitions: &Definitions) -> AppResult<AppState> {
    if control.gateway.status().state == "running" {
        let _ = control.service.apply_definitions(&control.gateway, version, definitions, false).await;
    }
    control.service.finish_mutation();
    crate::tray::refresh_tray(app);
    control.service.state()
}

/// 创建 Provider（上游创建输入并保存）
#[tauri::command]
pub async fn create_provider(app: AppHandle, input: ProviderInput, runtime: State<'_, AppRuntime>) -> CmdResult<AppState> {
    let control = extract_control(&runtime);
    control.service.ensure_not_maintenance().map_err(to_command_error)?;
    let _guard = control.service.write_guard().await;
    control.service.ensure_not_maintenance().map_err(to_command_error)?;
    control.service.clear_warning();
    let result = async {
        validate_provider(&input)?;
        let mut definitions = control.service.definitions()?;
        if definitions.providers.iter().any(|p| p.code == input.code || p.id == input.code) { return Err(AppError::DefinitionConflict); }
        let mut provider = Provider { id: Uuid::new_v4().to_string(), code: input.code, name: input.name.trim().into(), endpoint: input.endpoint, protocol: input.protocol, enabled: input.enabled, credential_ref: None, header_names: vec![], has_credentials: false, ua_allowlist: input.ua_allowlist };
        let (_, new_credential) = store_provider_credentials(&control, None, input.api_key, input.headers, &mut provider)?;
        definitions.providers.push(provider);
        let version = persist_provider(&control, &definitions, None, new_credential.as_ref())?;
        finish_definition_write(&app, &control, version, &definitions).await
    }.await;
    result.map_err(to_command_error)
}

/// 更新 Provider（上游字段与凭据更新）
#[tauri::command]
pub async fn update_provider(app: AppHandle, id: String, input: ProviderUpdate, runtime: State<'_, AppRuntime>) -> CmdResult<AppState> {
    let control = extract_control(&runtime);
    control.service.ensure_not_maintenance().map_err(to_command_error)?;
    let _guard = control.service.write_guard().await;
    control.service.ensure_not_maintenance().map_err(to_command_error)?;
    control.service.clear_warning();
    let result = async {
        let mut definitions = control.service.definitions()?;
        let index = definitions.providers.iter().position(|p| p.id == id).ok_or(AppError::NotFound)?;
        let previous = definitions.providers[index].clone();
        let candidate = ProviderInput { code: previous.code.clone(), name: input.name.clone().unwrap_or(previous.name.clone()), endpoint: input.endpoint.clone().unwrap_or(previous.endpoint.clone()), protocol: input.protocol.unwrap_or(previous.protocol), enabled: input.enabled.unwrap_or(previous.enabled), ua_allowlist: input.ua_allowlist.clone().or(previous.ua_allowlist.clone()), api_key: input.api_key.clone(), headers: input.headers.clone() };
        validate_provider(&candidate)?;
        let mut provider = previous.clone();
        provider.name = candidate.name.trim().into(); provider.endpoint = candidate.endpoint; provider.protocol = candidate.protocol; provider.enabled = candidate.enabled; provider.ua_allowlist = candidate.ua_allowlist;
        let (old_reference, new_credential) = store_provider_credentials(&control, Some(&previous), input.api_key, input.headers, &mut provider)?;
        definitions.providers[index] = provider;
        let version = persist_provider(&control, &definitions, old_reference.as_deref(), new_credential.as_ref())?;
        finish_definition_write(&app, &control, version, &definitions).await
    }.await;
    result.map_err(to_command_error)
}

/// 删除 Provider（上游及关联路由删除）
#[tauri::command]
pub async fn delete_provider(app: AppHandle, id: String, runtime: State<'_, AppRuntime>) -> CmdResult<AppState> {
    let control = extract_control(&runtime);
    control.service.ensure_not_maintenance().map_err(to_command_error)?;
    let _guard = control.service.write_guard().await;
    control.service.ensure_not_maintenance().map_err(to_command_error)?;
    control.service.clear_warning();
    let result = async {
        let mut definitions = control.service.definitions()?;
        let index = definitions.providers.iter().position(|p| p.id == id).ok_or(AppError::NotFound)?;
        let removed = definitions.providers.remove(index);
        definitions.routes.retain(|route| route.provider_id != id);
        let version = persist_provider(&control, &definitions, removed.credential_ref.as_deref(), None)?;
        finish_definition_write(&app, &control, version, &definitions).await
    }.await;
    result.map_err(to_command_error)
}

/// 发现模型（模型发现命令）
#[tauri::command]
pub async fn discover_models(id: String, runtime: State<'_, AppRuntime>) -> CmdResult<Value> {
    let control = extract_control(&runtime);
    let result = async {
        let provider = control.service.definitions()?.providers.into_iter()
            .find(|provider| provider.id == id).ok_or(AppError::NotFound)?;
        validate_endpoint(&provider.endpoint)?;
        if control.service.mode() == "demo" && !is_loopback(&provider.endpoint) { return Err(AppError::DiscoveryFailed); }
        let credentials = control.service.provider_credentials(&provider.id)?;
        let user_agent = crate::core::http::resolve_user_agent(&provider.ua_allowlist, None);
        let models = crate::core::discovery::discover(&provider, &credentials, &user_agent).await?;
        Ok(json!({ "endpoint": provider.endpoint, "models": models }))
    }.await;
    result.map_err(to_command_error)
}

fn is_loopback(endpoint: &str) -> bool {
    reqwest::Url::parse(endpoint).ok().and_then(|url| url.host_str().map(str::to_owned))
        .is_some_and(|host| host == "127.0.0.1" || host == "localhost" || host == "::1")
}

/// 校验模型路由输入，保持上游模型标识原样。
fn validate_route_input(input: &RouteInput) -> AppResult<()> {
    if input.provider_id.is_empty() || input.provider_id.encode_utf16().count() > 512 || !valid_code(&input.model_code)
        || input.upstream_model_id.is_empty() || input.upstream_model_id.encode_utf16().count() > 512
        || input.upstream_model_id.chars().any(|c| matches!(c, '\r' | '\n' | '\0'))
        || input.name.trim().is_empty() || input.name.trim().encode_utf16().count() > 512 {
        return Err(AppError::InvalidInput);
    }
    if let Some(endpoint) = &input.discovery_endpoint { validate_endpoint(endpoint)?; }
    Ok(())
}

/// 保存模型路由，按模型身份合并能力与来源。
fn upsert_route(definitions: &mut Definitions, id: Option<&str>, mut input: RouteInput) -> AppResult<()> {
    input.provider_id = input.provider_id.trim().into();
    validate_route_input(&input)?;
    let provider = definitions.providers.iter().find(|p| p.id == input.provider_id).ok_or(AppError::NotFound)?;
    if input.discovery_endpoint.as_ref().is_some_and(|endpoint| endpoint != &provider.endpoint) {
        return Err(AppError::DiscoveryEndpointChanged);
    }
    let alias = format!("{}/{}", provider.code, input.model_code);
    if definitions.routes.iter().any(|route| Some(route.id.as_str()) != id && route.alias == alias) { return Err(AppError::DefinitionConflict); }
    let previous = id.and_then(|target| definitions.routes.iter().find(|route| route.id == target));
    if id.is_some() && previous.is_none() { return Err(AppError::NotFound); }
    let same_model = previous.filter(|route| route.provider_id == input.provider_id && route.upstream_model_id == input.upstream_model_id);
    let (base, mut sources) = match same_model {
        Some(route) => (route.capabilities.clone(), route.capability_sources.clone()),
        None => {
            let mut base = Capabilities::default();
            let mut sources = std::collections::BTreeMap::new();
            if matches!(input.upstream_model_id.as_str(), "gpt-4o" | "gpt-4o-mini") {
                base.input_modalities.push("image".into());
                for key in ["inputModalities", "outputModalities"] { sources.insert(key.into(), CapabilitySource::Catalog); }
            }
            (base, Some(sources))
        }
    };
    let mut merged = serde_json::to_value(base).map_err(|_| AppError::OperationFailed)?;
    let fields = merged.as_object_mut().ok_or(AppError::OperationFailed)?;
    let supplied_sources = input.capability_sources.unwrap_or_default();
    if supplied_sources.keys().any(|key| !fields.contains_key(key)) { return Err(AppError::InvalidInput); }
    let unknown_keys = supplied_sources.iter().filter_map(|(key, source)| (*source == CapabilitySource::Unknown).then_some(key.clone())).collect::<Vec<_>>();
    if sources.is_none() && !unknown_keys.is_empty() {
        sources = Some(std::collections::BTreeMap::new());
    }
    if let Some(sources) = &mut sources {
        for key in &unknown_keys {
            if same_model.is_some() { sources.insert(key.clone(), CapabilitySource::Unknown); }
        }
    }
    for (key, mut value) in input.capabilities {
        let current = fields.get_mut(&key).ok_or(AppError::InvalidInput)?;
        match key.as_str() {
            "contextWindow" | "maxOutputTokens" if !value.is_null() && !value.as_i64().is_some_and(|limit| (1..=9_007_199_254_740_991).contains(&limit)) => return Err(AppError::InvalidInput),
            "inputModalities" | "outputModalities" | "reasoningEfforts" => {
                for item in value.as_array_mut().ok_or(AppError::InvalidInput)? {
                    let text = item.as_str().map(str::trim).filter(|text| !text.is_empty() && text.encode_utf16().count() <= 512).ok_or(AppError::InvalidInput)?;
                    *item = Value::String(text.into());
                }
            }
            "tools" | "reasoning" | "canDisableReasoning" if !value.is_boolean() => return Err(AppError::InvalidInput),
            _ => {}
        }
        let source = supplied_sources.get(&key).copied();
        if source == Some(CapabilitySource::Unknown) { continue; }
        if let Some(sources) = &mut sources {
            if same_model.is_none() || *current != value || source == Some(CapabilitySource::Manual) {
                sources.insert(key, if previous.is_none() { source.unwrap_or(CapabilitySource::Manual) } else { CapabilitySource::Manual });
            }
        }
        *current = value;
    }
    let capabilities = serde_json::from_value(merged).map_err(|_| AppError::InvalidInput)?;
    definitions.routes.retain(|route| Some(route.id.as_str()) != id);
    definitions.routes.push(ModelRoute { id: id.map(str::to_owned).unwrap_or_else(|| Uuid::new_v4().to_string()), provider_id: input.provider_id, alias, model_code: input.model_code, upstream_model_id: input.upstream_model_id, name: input.name.trim().into(), enabled: input.enabled, capabilities, capability_sources: sources });
    Ok(())
}

/// 创建路由（模型路由创建输入）
#[tauri::command]
pub async fn create_route(app: AppHandle, input: RouteInput, runtime: State<'_, AppRuntime>) -> CmdResult<AppState> {
    let control = extract_control(&runtime);
    control.service.ensure_not_maintenance().map_err(to_command_error)?;
    let _guard = control.service.write_guard().await;
    control.service.ensure_not_maintenance().map_err(to_command_error)?;
    control.service.clear_warning();
    let result = async { let mut definitions = control.service.definitions()?; upsert_route(&mut definitions, None, input)?; let version = persist_mutation(&control, &definitions)?; finish_definition_write(&app, &control, version, &definitions).await }.await;
    result.map_err(to_command_error)
}

/// 更新路由（模型路由补丁）
#[tauri::command]
pub async fn update_route(app: AppHandle, id: String, input: RoutePatch, runtime: State<'_, AppRuntime>) -> CmdResult<AppState> {
    let control = extract_control(&runtime);
    control.service.ensure_not_maintenance().map_err(to_command_error)?;
    let _guard = control.service.write_guard().await;
    control.service.ensure_not_maintenance().map_err(to_command_error)?;
    control.service.clear_warning();
    let result = async {
        let mut definitions = control.service.definitions()?;
        let previous = definitions.routes.iter().find(|route| route.id == id).cloned().ok_or(AppError::NotFound)?;
        let route_input = RouteInput {
            provider_id: input.provider_id.unwrap_or(previous.provider_id),
            model_code: input.model_code.unwrap_or(previous.model_code),
            upstream_model_id: input.upstream_model_id.unwrap_or(previous.upstream_model_id),
            name: input.name.unwrap_or(previous.name),
            enabled: input.enabled.unwrap_or(previous.enabled),
            capabilities: input.capabilities.unwrap_or_default(),
            capability_sources: input.capability_sources,
            discovery_endpoint: input.discovery_endpoint,
        };
        upsert_route(&mut definitions, Some(&id), route_input)?;
        let version = persist_mutation(&control, &definitions)?;
        finish_definition_write(&app, &control, version, &definitions).await
    }.await;
    result.map_err(to_command_error)
}

/// 删除路由（模型路由删除）
#[tauri::command]
pub async fn delete_route(app: AppHandle, id: String, runtime: State<'_, AppRuntime>) -> CmdResult<AppState> {
    let control = extract_control(&runtime);
    control.service.ensure_not_maintenance().map_err(to_command_error)?;
    let _guard = control.service.write_guard().await;
    control.service.ensure_not_maintenance().map_err(to_command_error)?;
    control.service.clear_warning();
    let result = async { let mut definitions = control.service.definitions()?; let before = definitions.routes.len(); definitions.routes.retain(|route| route.id != id); if before == definitions.routes.len() { return Err(AppError::NotFound); } let version = persist_mutation(&control, &definitions)?; finish_definition_write(&app, &control, version, &definitions).await }.await;
    result.map_err(to_command_error)
}

/// 写入前确保网关运行最新配置（工具写入前置）。
async fn ensure_gateway_current(control: &GatewayControl) -> AppResult<()> {
    if control.gateway.status().state != "running" { return Ok(()); }
    let saved = control.service.versions()?.saved;
    if control.gateway.status().version == Some(saved) { return Ok(()); }
    let definitions = control.service.definitions()?;
    control.service.apply_definitions(&control.gateway, saved, &definitions, false).await
}

/// 工具预设（预设查询命令）
#[tauri::command]
pub fn target_presets(runtime: State<'_, AppRuntime>) -> CmdResult<Value> {
    Ok(json!({ "presets": runtime.service.targets().lock().presets() }))
}

/// 探测工具（目标探测命令）
#[tauri::command]
pub fn detect_targets(input: Value, runtime: State<'_, AppRuntime>) -> CmdResult<Value> {
    runtime.service.targets().lock().detect(&input).map_err(to_command_error)
}

/// 执行目标变更（接入配置写入与状态回执）。
async fn mutate_target(
    service: &ManagementService,
    mutation: impl FnOnce(&crate::core::targets::TargetManager) -> AppResult<()> + Send,
) -> AppResult<AppState> {
    service.ensure_not_maintenance()?;
    let _write = service.write_guard().await;
    service.ensure_not_maintenance()?;
    {
        let targets = service.targets().lock();
        mutation(&targets)?;
    }
    service.finish_mutation();
    service.state()
}

/// 创建目标（目标创建命令）
#[tauri::command]
pub async fn create_target(input: Value, runtime: State<'_, AppRuntime>) -> CmdResult<AppState> {
    let control = extract_control(&runtime);
    mutate_target(&control.service, |targets| targets.create(&input)).await.map_err(to_command_error)
}

/// 更新目标（目标更新命令）
#[tauri::command]
pub async fn update_target(id: String, input: Value, runtime: State<'_, AppRuntime>) -> CmdResult<AppState> {
    let control = extract_control(&runtime);
    mutate_target(&control.service, |targets| targets.update(&id, &input)).await.map_err(to_command_error)
}

/// 删除目标（目标删除命令）
#[tauri::command]
pub async fn remove_target(id: String, runtime: State<'_, AppRuntime>) -> CmdResult<AppState> {
    let control = extract_control(&runtime);
    mutate_target(&control.service, |targets| targets.remove(&id)).await.map_err(to_command_error)
}

/// 预览目标（写入预览命令）
#[tauri::command]
pub fn preview_target(id: String, input: Value, runtime: State<'_, AppRuntime>) -> CmdResult<Value> {
    runtime.service.targets().lock().preview(&id, &input).map_err(to_command_error)
}

/// 确认目标（写入确认命令）
#[tauri::command]
pub async fn commit_target(id: String, input: Value, runtime: State<'_, AppRuntime>) -> CmdResult<AppState> {
    let control = extract_control(&runtime);
    control.service.ensure_not_maintenance().map_err(to_command_error)?;
    let _guard = control.service.write_guard().await;
    control.service.ensure_not_maintenance().map_err(to_command_error)?;
    let result = async {
        ensure_gateway_current(&control).await?;
        control.service.targets().lock().commit(&id, &input)?;
        control.service.state()
    }.await;
    result.map_err(to_command_error)
}

/// 导出定义（配置导出命令）
#[tauri::command]
pub fn export_definitions(runtime: State<'_, AppRuntime>) -> CmdResult<Value> {
    let definitions = runtime.service.definitions().map_err(to_command_error)?;
    let providers = definitions.providers.into_iter().map(|provider| json!({
        "id": provider.id, "code": provider.code, "name": provider.name, "endpoint": provider.endpoint,
        "protocol": provider.protocol, "enabled": provider.enabled, "headerNames": [],
        "hasCredentials": false, "uaAllowlist": provider.ua_allowlist,
    })).collect::<Vec<_>>();
    Ok(json!({ "providers": providers, "routes": definitions.routes }))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ImportProvider {
    id: String,
    code: String,
    name: String,
    endpoint: String,
    #[serde(default = "import_protocol")]
    protocol: ProviderProtocol,
    #[serde(default = "import_true")]
    enabled: bool,
    #[serde(default)]
    ua_allowlist: Option<Vec<String>>,
    // 导出文件保留展示字段；导入时忽略，不接受凭据明文。
    #[serde(default, rename = "headerNames")]
    _header_names: Vec<String>,
    #[serde(default, rename = "hasCredentials")]
    _has_credentials: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ImportRoute {
    id: String,
    provider_id: String,
    alias: String,
    model_code: String,
    upstream_model_id: String,
    name: String,
    #[serde(default = "import_true")]
    enabled: bool,
    capabilities: Capabilities,
    capability_sources: Option<std::collections::BTreeMap<String, CapabilitySource>>,
}

fn import_protocol() -> ProviderProtocol { ProviderProtocol::Chat }
fn import_true() -> bool { true }

/// 构造导入后的定义集合（导入校验与并集合并）。
fn build_import_definitions(existing: &Definitions, input: &Value) -> AppResult<Definitions> {
    let object = input.as_object().ok_or(AppError::InvalidInput)?;
    if object.keys().any(|key| key != "providers" && key != "routes") { return Err(AppError::InvalidInput); }
    let provider_values = object.get("providers").and_then(Value::as_array).ok_or(AppError::InvalidInput)?;
    let route_values = object.get("routes").and_then(Value::as_array).ok_or(AppError::InvalidInput)?;
    let providers = provider_values.iter().cloned().map(serde_json::from_value::<ImportProvider>)
        .collect::<Result<Vec<_>, _>>().map_err(|_| AppError::InvalidInput)?;
    let routes = route_values.iter().cloned().map(serde_json::from_value::<ImportRoute>)
        .collect::<Result<Vec<_>, _>>().map_err(|_| AppError::InvalidInput)?;
    for provider in &providers {
        if !valid_code(&provider.code) || provider.name.trim().is_empty() { return Err(AppError::InvalidInput); }
        validate_endpoint(&provider.endpoint)?;
    }
    for route in &routes {
        if !valid_code(&route.model_code) || route.upstream_model_id.is_empty() { return Err(AppError::InvalidInput); }
        if let Some(sources) = &route.capability_sources {
            let capabilities = serde_json::to_value(&route.capabilities).map_err(|_| AppError::InvalidInput)?;
            for key in sources.keys() {
                if capabilities.get(key).is_none() || capabilities.get(key).is_some_and(Value::is_null) { return Err(AppError::InvalidInput); }
            }
        }
    }
    let mut definitions = existing.clone();
    let mut ids = definitions.providers.iter().map(|provider| provider.id.clone())
        .chain(definitions.routes.iter().map(|route| route.id.clone()))
        .collect::<std::collections::HashSet<_>>();
    let mut codes = definitions.providers.iter().map(|provider| provider.code.clone()).collect::<std::collections::HashSet<_>>();
    let mut aliases = definitions.routes.iter().map(|route| route.alias.clone()).collect::<std::collections::HashSet<_>>();
    for provider in &providers {
        if !ids.insert(provider.id.clone()) || !codes.insert(provider.code.clone()) { return Err(AppError::DefinitionConflict); }
        definitions.providers.push(Provider {
            id: provider.id.clone(), code: provider.code.clone(), name: provider.name.trim().into(),
            endpoint: provider.endpoint.clone(), protocol: provider.protocol, enabled: provider.enabled,
            credential_ref: None, header_names: vec![], has_credentials: false, ua_allowlist: provider.ua_allowlist.clone(),
        });
    }
    for route in &routes {
        if !ids.insert(route.id.clone()) || !aliases.insert(route.alias.clone()) { return Err(AppError::DefinitionConflict); }
        definitions.routes.push(ModelRoute {
            id: route.id.clone(), provider_id: route.provider_id.clone(), alias: route.alias.clone(),
            model_code: route.model_code.clone(), upstream_model_id: route.upstream_model_id.clone(),
            name: route.name.trim().into(), enabled: route.enabled, capabilities: route.capabilities.clone(),
            capability_sources: route.capability_sources.clone(),
        });
    }
    Ok(definitions)
}

/// 导入定义（配置导入命令）
#[tauri::command]
pub async fn import_definitions(app: AppHandle, input: Value, runtime: State<'_, AppRuntime>) -> CmdResult<AppState> {
    let control = extract_control(&runtime);
    control.service.ensure_not_maintenance().map_err(to_command_error)?;
    let _guard = control.service.write_guard().await;
    control.service.ensure_not_maintenance().map_err(to_command_error)?;
    control.service.clear_warning();
    let result = async {
        let definitions = build_import_definitions(&control.service.definitions()?, &input)?;
        let version = persist_mutation(&control, &definitions)?;
        finish_definition_write(&app, &control, version, &definitions).await
    }.await;
    result.map_err(to_command_error)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::repository::Repository;

    /// 验证目标写入回执不持有目标锁，失败不发布成功事件。
    #[test]
    fn target_mutations_release_lock_before_state_receipt() {
        use crate::core::{credentials::CredentialStore, service::StatePublisher, targets::TargetManager};
        use parking_lot::Mutex;
        use std::sync::atomic::{AtomicUsize, Ordering};

        struct TestPublisher(AtomicUsize);
        impl StatePublisher for TestPublisher {
            fn gateway_changed(&self, _: &crate::core::models::GatewayStatus) {}
            fn config_mutated(&self) { self.0.fetch_add(1, Ordering::Relaxed); }
        }
        let dir = std::env::temp_dir().join(format!("buddymux-target-command-{}", Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("models.json").to_string_lossy().into_owned();
        let (sender, receiver) = std::sync::mpsc::channel();
        let worker = std::thread::spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread().build().unwrap();
            runtime.block_on(async {
                let repo = Arc::new(Mutex::new(Repository::open(std::path::Path::new(":memory:")).unwrap()));
                let publisher = Arc::new(TestPublisher(AtomicUsize::new(0)));
                let service = ManagementService::new(
                    repo.clone(), Arc::new(CredentialStore::new(repo.clone())),
                    Arc::new(Mutex::new(TargetManager::new(repo, "fixture-token".into(), "test".into(), "fixture-only".into(), 0))),
                    publisher.clone(), "test".into(), "fixture-only".into(), "fixture-token".into(), 0,
                );
                let created = mutate_target(&service, |targets| targets.create(&json!({
                    "name":"Fixture", "tool":"workbuddy", "path":path,
                    "selection":{"mode":"selected","routeIds":[]}
                }))).await.unwrap();
                let id = created.targets.iter().find(|target| target.name == "Fixture").unwrap().id.clone();
                let updated = mutate_target(&service, |targets| targets.update(&id, &json!({"name":"Updated","expectedRevision":1}))).await.unwrap();
                assert_eq!(updated.targets.iter().find(|target| target.id == id).unwrap().name, "Updated");
                assert!(mutate_target(&service, |targets| targets.update(&id, &json!({"name":"Stale","expectedRevision":1}))).await.is_err());
                let removed = mutate_target(&service, |targets| targets.remove(&id)).await.unwrap();
                assert!(!removed.targets.iter().any(|target| target.id == id));
                assert_eq!(publisher.0.load(Ordering::Relaxed), 3);
                sender.send(()).unwrap();
            });
        });
        receiver.recv_timeout(std::time::Duration::from_secs(3)).expect("target command receipt deadlocked");
        worker.join().unwrap();
        assert!(!dir.join("models.json").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// 验证提交失败后新凭据被补偿删除，原凭据和版本不变。
    #[test]
    fn provider_write_rolls_back_new_credentials() {
        use crate::core::{credentials::CredentialStore, service::StatePublisher, targets::TargetManager};
        use parking_lot::Mutex;

        struct TestPublisher;
        impl StatePublisher for TestPublisher {
            fn gateway_changed(&self, _: &crate::core::models::GatewayStatus) {}
            fn config_mutated(&self) {}
        }
        let repo = Arc::new(Mutex::new(Repository::open(std::path::Path::new(":memory:")).unwrap()));
        let credentials = Arc::new(CredentialStore::new(repo.clone()));
        let control = GatewayControl {
            service: Arc::new(ManagementService::new(repo.clone(), credentials.clone(), Arc::new(Mutex::new(TargetManager::new(repo.clone(), "mock-token".into(), "test".into(), "fixture-only".into(), 0))), Arc::new(TestPublisher), "test".into(), "fixture-only".into(), "mock-token".into(), 0)),
            gateway: Arc::new(GatewayController::new(0)),
        };
        let mut definitions: Definitions = serde_json::from_value(json!({"providers":[{
            "id":"p", "code":"mock", "name":"Mock", "endpoint":"http://127.0.0.1:1", "protocol":"chat", "enabled":true,
            "credentialRef":null, "headerNames":[], "hasCredentials":false
        }], "routes":[]})).unwrap();
        let (_, first) = store_provider_credentials(&control, None, Some("fixture-first".into()), Some(Default::default()), &mut definitions.providers[0]).unwrap();
        let previous = definitions.providers[0].clone();
        assert_eq!(persist_provider(&control, &definitions, None, first.as_ref()).unwrap(), 1);
        let (old_reference, new_credential) = store_provider_credentials(&control, Some(&previous), Some("fixture-second".into()), None, &mut definitions.providers[0]).unwrap();
        let new_reference = definitions.providers[0].credential_ref.clone().unwrap();
        definitions.providers.push(previous.clone());
        assert!(matches!(persist_provider(&control, &definitions, old_reference.as_deref(), new_credential.as_ref()), Err(AppError::DefinitionConflict)));
        assert!(credentials.get(&new_reference).unwrap().is_none());
        assert_eq!(control.service.provider_api_key("p").unwrap(), "fixture-first");
        assert_eq!(repo.lock().versions().unwrap().saved, 1);
        assert_eq!(repo.lock().definitions().unwrap().providers, [previous]);
    }

    /// 验证路由新增、局部更新、冲突回滚及删除分配。
    #[test]
    fn route_write_preserves_capabilities_and_prunes_deleted_assignments() {
        let mut repo = Repository::open(std::path::Path::new(":memory:")).unwrap();
        let mut definitions: Definitions = serde_json::from_value(json!({"providers":[{
            "id":"p", "code":"mock", "name":"Mock", "endpoint":"http://127.0.0.1:1", "protocol":"chat", "enabled":true,
            "credentialRef":null, "headerNames":[], "hasCredentials":false
        }], "routes":[]})).unwrap();
        let mut input: RouteInput = serde_json::from_value(json!({
            "providerId":"p", "modelCode":"chat", "upstreamModelId":"gpt-4o", "name":"Mock",
            "capabilities":{"tools":true}, "capabilitySources":{"tools":"upstream"}
        })).unwrap();
        upsert_route(&mut definitions, None, input.clone()).unwrap();
        assert!(matches!(upsert_route(&mut definitions, None, input.clone()), Err(AppError::DefinitionConflict)));
        let route_id = definitions.routes[0].id.clone();
        assert_eq!(repo.replace_definitions(&definitions).unwrap(), 1);
        input.capabilities.clear();
        input.capability_sources = None;
        input.enabled = false;
        upsert_route(&mut definitions, Some(&route_id), input).unwrap();
        let route = &definitions.routes[0];
        assert_eq!(route.alias, "mock/chat");
        assert!(route.capabilities.tools);
        assert_eq!(route.capability_sources.as_ref().unwrap()["tools"], CapabilitySource::Upstream);
        assert_eq!(route.capabilities.input_modalities, ["text", "image"]);
        assert!(!route.enabled);
        let mut reset: RouteInput = serde_json::from_value(json!({
            "providerId":"p", "modelCode":"chat", "upstreamModelId":"gpt-4o", "name":"Mock",
            "capabilities":{}, "capabilitySources":{"tools":"unknown"}
        })).unwrap();
        reset.enabled = false;
        upsert_route(&mut definitions, Some(&route_id), reset).unwrap();
        let route = &definitions.routes[0];
        assert!(route.capabilities.tools);
        assert_eq!(route.capability_sources.as_ref().unwrap()["tools"], CapabilitySource::Unknown);
        assert_eq!(route.capability_sources.as_ref().unwrap()["inputModalities"], CapabilitySource::Catalog);
        assert_eq!(repo.replace_definitions(&definitions).unwrap(), 2);
        let no_source: ModelRoute = serde_json::from_value(json!({
            "id":"no-source", "providerId":"p", "alias":"mock/no-source", "modelCode":"no-source", "upstreamModelId":"no-source-upstream", "name":"No Source", "enabled":true,
            "capabilities":{"contextWindow":null,"maxOutputTokens":null,"inputModalities":["text"],"outputModalities":["text"],"tools":true,"reasoning":true,"reasoningEfforts":[],"canDisableReasoning":false}
        })).unwrap();
        let mut no_source_definitions = definitions.clone();
        no_source_definitions.routes.push(no_source);
        let no_source_reset: RouteInput = serde_json::from_value(json!({
            "providerId":"p", "modelCode":"no-source", "upstreamModelId":"no-source-upstream", "name":"No Source",
            "capabilities":{}, "capabilitySources":{"tools":"unknown"}
        })).unwrap();
        upsert_route(&mut no_source_definitions, Some("no-source"), no_source_reset).unwrap();
        let no_source_route = no_source_definitions.routes.iter().find(|item| item.id == "no-source").unwrap();
        assert!(no_source_route.capabilities.tools);
        assert_eq!(no_source_route.capability_sources.as_ref().unwrap()["tools"], CapabilitySource::Unknown);
        assert_eq!(no_source_route.capability_sources.as_ref().unwrap().get("reasoning"), None);
        assert_eq!(repo.definitions().unwrap(), definitions);
        let mut conflicting = definitions.clone();
        conflicting.routes.push(conflicting.routes[0].clone());
        assert!(repo.replace_definitions(&conflicting).is_err());
        assert_eq!(repo.versions().unwrap().saved, 2);
        assert_eq!(repo.definitions().unwrap(), definitions);
        repo.connection().execute("INSERT INTO client_targets (id,name,tool,path,owner,revision,selection) VALUES ('t','Fixture','workbuddy','fixture','owner',1,?)", [json!({"mode":"selected","routeIds":[route_id]}).to_string()]).unwrap();
        definitions.routes.clear();
        assert_eq!(repo.replace_definitions(&definitions).unwrap(), 3);
        let (selection, revision): (String, u64) = repo.connection().query_row("SELECT selection, revision FROM client_targets WHERE id='t'", [], |row| Ok((row.get(0)?, row.get(1)?))).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&selection).unwrap()["routeIds"], json!([]));
        assert_eq!(revision, 2);
    }

    /// 验证导入仅追加且拒绝秘密字段与重复标识。
    #[test]
    fn import_is_additive_and_rejects_secrets() {
        let existing: Definitions = serde_json::from_value(json!({
            "providers":[{ "id":"p", "code":"one", "name":"One", "endpoint":"http://127.0.0.1:1", "protocol":"chat", "enabled":true,
                "credentialRef":null, "headerNames":[], "hasCredentials":false }],
            "routes":[{ "id":"r", "providerId":"p", "alias":"one/chat", "modelCode":"chat", "upstreamModelId":"upstream",
                "name":"One Chat", "enabled":true,
                "capabilities":{"contextWindow":null,"maxOutputTokens":null,"inputModalities":["text"],"outputModalities":["text"],"tools":false,"reasoning":false,"reasoningEfforts":[],"canDisableReasoning":false},
                "capabilitySources":null }]
        })).unwrap();
        let capabilities = json!({"contextWindow":null,"maxOutputTokens":null,"inputModalities":["text"],"outputModalities":["text"],"tools":false,"reasoning":false,"reasoningEfforts":[],"canDisableReasoning":false});
        let input = json!({
            "providers":[{ "id":"p2", "code":"two", "name":"Two", "endpoint":"http://127.0.0.1:2", "headerNames":[], "hasCredentials":false }],
            "routes":[{ "id":"r2", "providerId":"p2", "alias":"two/chat", "modelCode":"chat", "upstreamModelId":"upstream", "name":"Two Chat", "capabilities":capabilities }]
        });
        let merged = build_import_definitions(&existing, &input).unwrap();
        assert_eq!((merged.providers.len(), merged.routes.len()), (2, 2));
        assert!(merged.providers[1].credential_ref.is_none());
        let duplicate = json!({ "providers":[{ "id":"p", "code":"dup", "name":"Dup", "endpoint":"http://127.0.0.1:3" }], "routes":[] });
        assert_eq!(build_import_definitions(&existing, &duplicate).unwrap_err().code(), "DEFINITION_CONFLICT");
        let secret = json!({ "providers":[{ "id":"p2", "code":"two", "name":"Two", "endpoint":"http://127.0.0.1:2", "apiKey":"fixture" }], "routes":[] });
        assert_eq!(build_import_definitions(&existing, &secret).unwrap_err().code(), "INVALID_INPUT");
    }
}

/// 预留：凭据写入校验辅助（凭据写入命令辅助）
#[allow(dead_code)]
fn parse_credential(value: &Value) -> AppResult<CredentialBundle> {
    serde_json::from_value(value.clone()).map_err(|_| AppError::InvalidInput)
}

/// 预留：生成 ID（标识生成辅助）
#[allow(dead_code)]
fn new_id() -> String {
    Uuid::new_v4().to_string()
}

/// 预留：协议解析（协议解析辅助）
#[allow(dead_code)]
fn parse_protocol(value: &str) -> ProviderProtocol {
    if value == "responses" {
        ProviderProtocol::Responses
    } else {
        ProviderProtocol::Chat
    }
}
