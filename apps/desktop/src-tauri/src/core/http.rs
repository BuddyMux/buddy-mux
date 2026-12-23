//! 本机推理 HTTP 网关（推理端点）：仅回环、Bearer、完整 alias，转发到上游。
//! 状态快照每次请求捕获；停止时拒绝新请求、排空在途并按期限取消。
use super::models::RuntimeSnapshot;
use super::protocol::{self, ProtocolError};
use super::routing::resolve_route;
use axum::body::{to_bytes, Body, Bytes};
use axum::extract::{Extension, Request, State};
use axum::http::header::{CONTENT_TYPE, HOST, USER_AGENT};
use axum::http::{HeaderName, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures::{Stream, StreamExt};
use parking_lot::Mutex;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{watch, RwLock};
use tokio::time::Instant;
use uuid::Uuid;

const MAX_BODY: usize = 16 * 1024 * 1024;
const HEADERS_TIMEOUT: Duration = Duration::from_secs(30);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(120);
const BUDDYMUX_UA: &str = concat!("BuddyMux/", env!("CARGO_PKG_VERSION")); // 产品默认出站标识随应用版本派生
const UA_REWRITES: [(&str, &str); 9] = [
    ("dsh", "deepseek-harness/0.2.3-alpha.3 (+https://github.com/deepseek-ai/deepseek-harness)"),
    ("opencode", "opencode/2.4.3"),
    ("zcode", "ZCode/3.11.2"),
    ("codex", "codex_cli_rs/0.172.0"),
    ("claude", "claude-cli/2.1.332 (external, cli)"),
    ("hermes", "HermesAgent/0.13.0"),
    ("openminis", "Minis/1.10"),
    ("workbuddy", "WorkBuddy/5.11.3"),
    ("cursor", "Cursor/1.0.0"),
];

/// 网关 HTTP 共享状态（请求边界上下文）。
#[derive(Clone)]
pub struct HttpState {
    /// 当前网关快照（版本与凭据均随请求捕获）。
    pub snapshot: Arc<RwLock<Option<Arc<RuntimeSnapshot>>>>,
    /// 停止中标志（停止后拒绝新请求）。
    pub stopping: Arc<AtomicBool>,
    /// 期望 Host（含实际监听端口）。
    pub expected_host: Arc<String>,
    /// 在途请求计数（停止排空依据）。
    pub active: Arc<watch::Sender<usize>>,
    /// 在途请求取消通道（停止截止后强制取消）。
    pub requests: Arc<Mutex<BTreeMap<Uuid, watch::Sender<bool>>>>,
    /// 上游 HTTP 客户端（禁自动跳转）。
    pub client: reqwest::Client,
}

impl HttpState {
    /// 构造 HTTP 共享状态（构造边界状态）。
    pub fn new(snapshot: RuntimeSnapshot, expected_host: String) -> Self {
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(HEADERS_TIMEOUT)
            .timeout(REQUEST_TIMEOUT)
            .build()
            .expect("构造上游客户端失败");
        Self {
            snapshot: Arc::new(RwLock::new(Some(Arc::new(snapshot)))),
            stopping: Arc::new(AtomicBool::new(false)),
            expected_host: Arc::new(expected_host),
            active: Arc::new(watch::channel(0).0),
            requests: Arc::new(Mutex::new(BTreeMap::new())),
            client,
        }
    }

    /// 取消全部在途请求（停止截止回调）。
    pub fn abort_all(&self) {
        for sender in self.requests.lock().values() {
            let _ = sender.send(true);
        }
    }

    /// 当前在途数量（停止排空检查）。
    pub fn active_count(&self) -> usize {
        *self.active.borrow()
    }

    /// 订阅在途数量（停止排空订阅）。
    pub fn subscribe_active(&self) -> watch::Receiver<usize> {
        self.active.subscribe()
    }

    /// 替换当前快照（原子热应用）。
    pub async fn apply_snapshot(&self, snapshot: RuntimeSnapshot) {
        *self.snapshot.write().await = Some(Arc::new(snapshot));
    }
}

/// 请求生命周期守卫（请求守卫）：离开作用域时取消上游并注销在途。
struct RequestGuard {
    state: HttpState,
    id: Uuid,
    cancel: watch::Sender<bool>,
}

impl Drop for RequestGuard {
    fn drop(&mut self) {
        let _ = self.cancel.send(true);
        self.state.active.send_modify(|count| *count = count.saturating_sub(1));
        self.state.requests.lock().remove(&self.id);
    }
}

impl HttpState {
    /// 登记在途请求（在途登记）。
    fn track(&self) -> (RequestGuard, watch::Receiver<bool>) {
        let id = Uuid::new_v4();
        let (cancel, receiver) = watch::channel(false);
        self.requests.lock().insert(id, cancel.clone());
        self.active.send_modify(|count| *count += 1);
        (RequestGuard { state: self.clone(), id, cancel }, receiver)
    }
}

/// 请求边界信息（请求上下文）：快照与请求 ID。
#[derive(Clone)]
struct RequestContext {
    snapshot: Arc<RuntimeSnapshot>,
    request_id: String,
}

/// 构造路由（路由装配）。
pub fn router(state: HttpState) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/v1/models", get(models))
        .route("/v1/chat/completions", post(chat))
        .layer(middleware::from_fn_with_state(state.clone(), boundary))
        .with_state(state)
}

/// 常量时间比较（令牌比较）。
fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() { return false; }
    let mut difference = 0u8;
    for (a, b) in left.iter().zip(right) { difference |= a ^ b; }
    difference == 0
}

/// 网关错误响应（错误响应构造）。
fn error_response(status: u16, code: &str, message: &str) -> Response {
    let status = StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    (status, Json(json!({ "error": { "code": code, "message": message } }))).into_response()
}

/// 协议失败转 HTTP 响应（协议错误映射）。
fn protocol_error(error: &ProtocolError) -> Response {
    error_response(error.status, error.code, &error.message)
}

/// 附加请求 ID（诊断头补充）。
fn with_request_id(mut response: Response, request_id: &str) -> Response {
    if let Ok(value) = HeaderValue::from_str(request_id) {
        response.headers_mut().insert("x-buddymux-request-id", value);
    }
    response
}

/// 本机同源与 Bearer 边界（请求边界中间件）。
async fn boundary(State(state): State<HttpState>, mut request: Request<Body>, next: Next) -> Response {
    let request_id = Uuid::new_v4().to_string();
    if state.stopping.load(Ordering::Acquire) {
        return with_request_id(error_response(503, "GATEWAY_STOPPING", "网关正在停止"), &request_id);
    }
    let host_ok = request.headers().get(HOST).and_then(|value| value.to_str().ok()) == Some(state.expected_host.as_str());
    let origin_ok = request.headers().get("origin").and_then(|value| value.to_str().ok())
        .map_or(true, |origin| origin == format!("http://{}", state.expected_host));
    let site_ok = request.headers().get("sec-fetch-site").and_then(|value| value.to_str().ok())
        .map_or(true, |site| site == "same-origin" || site == "none");
    if !host_ok || !origin_ok || !site_ok {
        return with_request_id(error_response(403, "LOCAL_REQUEST_REQUIRED", "仅接受本机同源请求"), &request_id);
    }
    let Some(snapshot) = state.snapshot.read().await.clone() else {
        return with_request_id(error_response(503, "GATEWAY_STOPPING", "网关正在停止"), &request_id);
    };
    if request.uri().path() != "/health" {
        let supplied = request.headers().get("authorization").and_then(|value| value.to_str().ok()).unwrap_or("");
        let expected = format!("Bearer {}", snapshot.token);
        if !constant_time_eq(supplied.as_bytes(), expected.as_bytes()) {
            return with_request_id(error_response(401, "UNAUTHORIZED", "本机网关凭据无效"), &request_id);
        }
    }
    request.extensions_mut().insert(RequestContext { snapshot, request_id: request_id.clone() });
    let mut response = next.run(request).await;
    if let Ok(value) = HeaderValue::from_str(&request_id) {
        response.headers_mut().insert("x-buddymux-request-id", value);
    }
    response
}

/// 健康检查（健康检查）：不泄露配置。
async fn health() -> Response {
    Json(json!({ "status": "ok" })).into_response()
}

/// 模型列表（模型列表）：只返回可解析的启用别名。
async fn models(Extension(context): Extension<RequestContext>) -> Response {
    let data: Vec<Value> = context.snapshot.routes.iter().filter_map(|route| {
        resolve_route(&context.snapshot, &route.alias).ok().map(|(provider, _)| json!({
            "id": route.alias,
            "object": "model",
            "created": 0,
            "owned_by": provider.provider.code,
        }))
    }).collect();
    Json(json!({ "object": "list", "data": data })).into_response()
}

/// 出站 UA 解析：多选白名单按勾选顺序取第一个有效标识作为出站 UA；未配置时保留入站标识。
pub(crate) fn resolve_user_agent(allowlist: &Option<Vec<String>>, incoming: Option<&str>) -> String {
    if let Some(values) = allowlist {
        for value in values {
            let target = value.trim();
            if target.is_empty() { continue; }
            return match UA_REWRITES.iter().find(|(id, _)| id.eq_ignore_ascii_case(target)) {
                Some((_, ua)) => (*ua).into(),
                None => target.into(),
            };
        }
    }
    incoming.map(str::trim).filter(|value| !value.is_empty()).unwrap_or(BUDDYMUX_UA).into()
}

/// 解析上游错误正文（上游错误提取）：限长、只取结构化文案并脱敏。
fn upstream_detail(raw: &[u8], secrets: &[&str]) -> String {
    let Ok(value) = serde_json::from_slice::<Value>(raw) else { return String::new(); };
    let mut message = String::new();
    if let Some(error) = value.get("error").filter(|item| item.is_object()) {
        for key in ["message", "type", "code"] {
            if let Some(text) = error.get(key).and_then(Value::as_str).filter(|text| !text.is_empty()) {
                message = text.into();
                break;
            }
        }
    }
    if message.is_empty() { message = value.get("message").and_then(Value::as_str).unwrap_or("").into(); }
    if message.is_empty() { return String::new(); }
    for secret in secrets.iter().filter(|value| value.len() >= 4) {
        message = message.replace(secret, "[已隐藏]");
    }
    let chars: Vec<char> = message.chars().collect();
    let mut output = String::new();
    let mut index = 0;
    let secret_char = |c: &char| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.');
    while index < chars.len() {
        if chars[index..].starts_with(&['s', 'k', '-']) && chars.len() > index + 7 && chars[index + 3..index + 7].iter().all(secret_char) {
            output.push_str("[已隐藏]");
            index += 7;
            while index < chars.len() && secret_char(&chars[index]) { index += 1; }
            continue;
        }
        if index + 6 <= chars.len() && chars[index..index + 6].iter().zip("bearer".chars()).all(|(a, b)| a.eq_ignore_ascii_case(&b)) {
            let mut cursor = index + 6;
            while cursor < chars.len() && chars[cursor].is_whitespace() { cursor += 1; }
            let start = cursor;
            while cursor < chars.len() && secret_char(&chars[cursor]) { cursor += 1; }
            if cursor - start >= 4 {
                output.push_str("Bearer [已隐藏]");
                index = cursor;
                continue;
            }
        }
        output.push(chars[index]);
        index += 1;
    }
    if output.chars().count() > 300 {
        output = output.chars().take(300).collect::<String>() + "…";
    }
    output
}

/// 读取并脱敏上游非 2xx 响应（错误正文读取）。
async fn read_error_detail(response: reqwest::Response, token: &str, api_key: &str, headers: &BTreeMap<String, String>) -> String {
    let mut response = response;
    let mut raw = Vec::new();
    while raw.len() < 8192 {
        let Ok(Some(chunk)) = response.chunk().await else { break; };
        let remaining = 8192 - raw.len();
        raw.extend_from_slice(&chunk[..chunk.len().min(remaining)]);
    }
    let mut secrets: Vec<&str> = vec![token, api_key];
    secrets.extend(headers.values().map(String::as_str));
    upstream_detail(&raw, &secrets)
}

/// 受控上游字节流（取消流）：客户端断开、停止或截止时失败终止。
fn guarded_stream<S>(
    source: S,
    cancel: watch::Receiver<bool>,
    deadline: Instant,
    guard: RequestGuard,
) -> Pin<Box<dyn Stream<Item = Result<Bytes, ProtocolError>> + Send>>
where
    S: Stream<Item = Result<Bytes, reqwest::Error>> + Send + Unpin + 'static,
{
    Box::pin(futures::stream::unfold(Some((source, deadline, guard)), move |state| {
        let mut cancel = cancel.clone();
        async move {
            let (mut source, deadline, guard) = state?;
            loop {
                tokio::select! {
                    changed = cancel.changed() => {
                        if changed.is_ok() && *cancel.borrow() {
                            return Some((Err(ProtocolError::new("GATEWAY_STOPPING", "网关正在停止", 503)), None));
                        }
                    }
                    _ = tokio::time::sleep_until(deadline) => {
                        return Some((Err(ProtocolError::new("UPSTREAM_TIMEOUT", "上游请求超时", 504)), None));
                    }
                    next = source.next() => match next {
                        Some(Ok(bytes)) => return Some((Ok(bytes), Some((source, deadline, guard)))),
                        Some(Err(_)) => return Some((Err(ProtocolError::new("UPSTREAM_UNAVAILABLE", "上游暂不可用", 502)), None)),
                        None => return None,
                    },
                }
            }
        }
    }))
}

/// 预驱动转换流至首帧：首帧前失败转 JSON，首帧后失败仅断连。
async fn prime_converted<S>(mut stream: S) -> Result<Pin<Box<dyn Stream<Item = Result<Bytes, ProtocolError>> + Send>>, ProtocolError>
where
    S: Stream<Item = Result<Bytes, ProtocolError>> + Send + Unpin + 'static,
{
    let first = match stream.next().await {
        Some(Ok(bytes)) => bytes,
        Some(Err(error)) => return Err(error),
        None => return Err(ProtocolError::new("UPSTREAM_STREAM_INCOMPLETE", "上游 SSE 在生成完成前结束", 502)),
    };
    let rest = futures::stream::unfold(Some(stream), |state| async move {
        let mut stream = state?;
        stream.next().await.map(|item| (item, Some(stream)))
    });
    Ok(Box::pin(futures::stream::once(async move { Ok(first) }).chain(rest)))
}

/// 添加流式响应头（流式头补充）。
fn stream_headers(response: &mut Response) {
    response.headers_mut().insert("cache-control", HeaderValue::from_static("no-cache"));
    response.headers_mut().insert("x-accel-buffering", HeaderValue::from_static("no"));
}

/// Chat Completions 入口（推理请求）。
async fn chat(State(state): State<HttpState>, request: Request<Body>) -> Response {
    let context = request.extensions().get::<RequestContext>().cloned().expect("boundary context");
    let request_id = context.request_id.clone();
    let (guard, cancel) = state.track();
    let result = chat_inner(&state, context, request, guard, cancel).await;
    match result {
        Ok(response) => with_request_id(response, &request_id),
        Err(error) => with_request_id(protocol_error(&error), &request_id),
    }
}

/// 推理请求主流程（请求转发）。
async fn chat_inner(
    state: &HttpState,
    context: RequestContext,
    request: Request<Body>,
    guard: RequestGuard,
    mut cancel: watch::Receiver<bool>,
) -> Result<Response, ProtocolError> {
    let incoming_ua = request.headers().get(USER_AGENT).and_then(|value| value.to_str().ok()).map(str::to_owned);
    let raw = to_bytes(request.into_body(), MAX_BODY).await.map_err(|_| ProtocolError::new("INVALID_REQUEST", "请求体过大或无效", 400))?;
    let body: Map<String, Value> = serde_json::from_slice(&raw).map_err(|_| ProtocolError::new("INVALID_REQUEST", "请求需要完整模型 alias", 400))?;
    if !body.get("model").and_then(Value::as_str).is_some_and(|value| !value.is_empty()) {
        return Err(ProtocolError::new("INVALID_REQUEST", "请求需要完整模型 alias", 400));
    }
    let alias = body["model"].as_str().expect("checked");
    let (provider, route) = resolve_route(&context.snapshot, alias).map_err(protocol::from_app_error)?;
    let protocol_type = provider.provider.protocol;
    let stream_requested = body.get("stream") == Some(&Value::Bool(true));
    let upstream_body = protocol::convert_request(protocol_type, &body, &route.upstream_model_id);
    let encoded = serde_json::to_vec(&upstream_body).map_err(|_| ProtocolError::upstream_protocol("上游请求格式无效"))?;
    let endpoint = provider.provider.endpoint.trim_end_matches('/');
    let url = format!("{}{}", endpoint, protocol::upstream_path(protocol_type));

    let mut builder = state.client.post(&url).header(CONTENT_TYPE, "application/json")
        .header(USER_AGENT, resolve_user_agent(&provider.provider.ua_allowlist, incoming_ua.as_deref()));
    for (name, value) in &provider.credentials.headers {
        let Ok(name) = HeaderName::from_bytes(name.to_ascii_lowercase().as_bytes()) else { continue; };
        if name == USER_AGENT { continue; }
        let Ok(value) = HeaderValue::from_str(value) else { continue; };
        builder = builder.header(name, value);
    }
    if !provider.credentials.api_key.is_empty() {
        let value = format!("Bearer {}", provider.credentials.api_key);
        if let Ok(value) = HeaderValue::from_str(&value) { builder = builder.header("authorization", value); }
    }
    let upstream_request = builder.body(encoded).build().map_err(|_| ProtocolError::new("INVALID_REQUEST", "上游地址无效", 400))?;

    let header_deadline = Instant::now() + HEADERS_TIMEOUT;
    let request_deadline = Instant::now() + REQUEST_TIMEOUT;
    let executed = tokio::select! {
        _ = cancel.changed() => return Err(ProtocolError::new("GATEWAY_STOPPING", "网关正在停止", 503)),
        result = tokio::time::timeout_at(header_deadline, state.client.execute(upstream_request)) => {
            result.map_err(|_| ProtocolError::new("UPSTREAM_TIMEOUT", "上游请求超时", 504))?
        }
    }.map_err(|_| ProtocolError::new("UPSTREAM_UNAVAILABLE", "上游暂不可用", 502))?;

    let status = executed.status();
    let content_type = executed.headers().get(CONTENT_TYPE).and_then(|value| value.to_str().ok()).unwrap_or("").to_owned();
    let is_sse = content_type.to_ascii_lowercase().starts_with("text/event-stream");
    let is_json = content_type.to_ascii_lowercase().starts_with("application/json");
    if !executed.status().is_success() {
        let detail = tokio::select! {
            biased;
            _ = cancel.changed() => return Err(ProtocolError::new("GATEWAY_STOPPING", "网关正在停止", 503)),
            result = tokio::time::timeout_at(request_deadline, read_error_detail(
                executed, &context.snapshot.token, &provider.credentials.api_key, &provider.credentials.headers,
            )) => result.map_err(|_| ProtocolError::new("UPSTREAM_TIMEOUT", "上游请求超时", 504))?,
        };
        let status = if (400..600).contains(&status.as_u16()) { status.as_u16() } else { 502 };
        let message = if detail.is_empty() { "上游请求失败".to_owned() } else { format!("上游请求失败：{detail}") };
        return Err(ProtocolError::new("UPSTREAM_ERROR", message, status));
    }
    if !is_sse && !is_json {
        return Err(ProtocolError::upstream_protocol("上游响应格式无效"));
    }

    if protocol_type == super::models::ProviderProtocol::Responses {
        if is_sse && !stream_requested {
            return Err(ProtocolError::upstream_protocol("请求了非流式，但上游返回了 SSE"));
        }
        if !is_sse && stream_requested {
            return Err(ProtocolError::upstream_protocol("请求了流式，但上游返回了非流式 JSON"));
        }
    }

    if !is_sse {
        let bytes = tokio::select! {
            _ = cancel.changed() => return Err(ProtocolError::new("GATEWAY_STOPPING", "网关正在停止", 503)),
            result = tokio::time::timeout_at(request_deadline, executed.bytes()) => {
                result.map_err(|_| ProtocolError::new("UPSTREAM_TIMEOUT", "上游请求超时", 504))?
            }
        }.map_err(|_| ProtocolError::new("UPSTREAM_UNAVAILABLE", "上游暂不可用", 502))?;
        let payload: Value = serde_json::from_slice(&bytes).map_err(|_| ProtocolError::upstream_protocol("上游响应格式无效"))?;
        let converted = protocol::convert_response(protocol_type, &payload, &route.alias)?;
        return Ok((status, [(CONTENT_TYPE, HeaderValue::from_static("application/json"))], Json(converted)).into_response());
    }

    let source = guarded_stream(executed.bytes_stream(), cancel, request_deadline, guard);
    let body = if protocol_type == super::models::ProviderProtocol::Responses {
        // 下游流式用量开关仅控制转换后的 Chat 响应，不发给 Responses 上游。
        let include_stream_usage = body.get("stream_options").and_then(|options| options.get("include_usage")).and_then(Value::as_bool) == Some(true);
        let converted: Pin<Box<dyn Stream<Item = Result<Bytes, ProtocolError>> + Send>> =
            Box::pin(protocol::responses_stream(&route.alias, include_stream_usage, source, Box::new(|_: &str| {})));
        Body::from_stream(prime_converted(converted).await?)
    } else {
        Body::from_stream(source)
    };
    let mut response = (status, [(CONTENT_TYPE, HeaderValue::from_str(&content_type).unwrap_or_else(|_| HeaderValue::from_static("text/event-stream")))], body).into_response();
    stream_headers(&mut response);
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 验证本机边界与出站 UA 改写规则。
    #[test]
    fn local_boundary_and_user_agent_rules() {
        assert_eq!(resolve_user_agent(&None, Some("  CodeBuddy/4.12.4")), "CodeBuddy/4.12.4");
        assert_eq!(resolve_user_agent(&Some(vec![]), None), BUDDYMUX_UA);
        assert_eq!(resolve_user_agent(&Some(vec!["codex".into()]), Some("CodeBuddy/4.12.4")), "codex_cli_rs/0.172.0");
        assert_eq!(resolve_user_agent(&Some(vec!["codex".into()]), None), "codex_cli_rs/0.172.0");
        assert_eq!(resolve_user_agent(&Some(vec!["codex".into(), "dsh".into()]), None), "codex_cli_rs/0.172.0");
        assert_eq!(resolve_user_agent(&Some(vec!["  MyAgent/9.9  ".into()]), Some("Other/1")), "MyAgent/9.9");
        assert!(constant_time_eq(b"Bearer token", b"Bearer token"));
        assert!(!constant_time_eq(b"Bearer token", b"Bearer tokeN"));
    }

    /// 验证上游错误正文脱敏与限长。
    #[test]
    fn upstream_error_is_redacted() {
        let raw = br#"{"error":{"message":"sk-abcdefgh Bearer sk-second key-one"}}"#;
        let detail = upstream_detail(raw, &["token-one", "key-one"]);
        assert!(!detail.contains("sk-abcdefgh"));
        assert!(!detail.contains("key-one"));
        assert!(detail.contains("[已隐藏]"));
        assert!(upstream_detail(br#"not json"#, &[]).is_empty());
    }

    use crate::core::gateway::GatewayController;
    use crate::core::models::{Capabilities, CredentialBundle, ModelRoute, Provider, ProviderProtocol, SnapshotProvider};
    use axum::extract::Json as AxumJson;
    use axum::http::Uri;
    use tokio::net::TcpListener;
    use tokio::task::JoinHandle;

    /// mock 上游捕获（上游夹具状态）。
    #[derive(Clone, Default)]
    struct Capture {
        path: Arc<Mutex<String>>,
        body: Arc<Mutex<Value>>,
        user_agent: Arc<Mutex<String>>,
        user_agent_count: Arc<Mutex<usize>>,
        secret_header: Arc<Mutex<String>>,
    }

    /// 构造隔离快照（快照夹具）。
    fn fixture_snapshot(endpoint_port: u16, protocol: ProviderProtocol) -> RuntimeSnapshot {
        let mut headers = BTreeMap::new();
        headers.insert("x-secret".into(), "secret-one".into());
        headers.insert("user-agent".into(), "LegacyFixture/1.0".into());
        RuntimeSnapshot {
            version: 7,
            token: "gateway-secret".into(),
            providers: vec![SnapshotProvider {
                provider: Provider {
                    id: "p".into(),
                    code: "one".into(),
                    name: "One".into(),
                    endpoint: format!("http://127.0.0.1:{endpoint_port}/one/v1"),
                    protocol,
                    enabled: true,
                    credential_ref: None,
                    header_names: vec!["x-secret".into(), "user-agent".into()],
                    has_credentials: true,
                    ua_allowlist: None,
                },
                credentials: CredentialBundle { api_key: "key-one".into(), headers },
            }],
            routes: vec![ModelRoute {
                id: "r".into(),
                provider_id: "p".into(),
                alias: "one/chat".into(),
                model_code: "chat".into(),
                upstream_model_id: "family/shared".into(),
                name: "One Chat".into(),
                enabled: true,
                capabilities: Capabilities::default(),
                capability_sources: None,
            }],
        }
    }

    /// 启动 mock 上游（隔离回环服务）。
    async fn spawn_upstream(app: Router) -> (u16, JoinHandle<()>) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.expect("bind upstream");
        let port = listener.local_addr().expect("upstream addr").port();
        let handle = tokio::spawn(async move { let _ = axum::serve(listener, app).await; });
        (port, handle)
    }

    /// 启动真实网关夹具（短停止期限便于验证取消）。
    async fn spawn_gateway(snapshot: RuntimeSnapshot) -> (GatewayController, u16) {
        let gateway = GatewayController::new_with_grace(0, Duration::from_millis(120));
        gateway.start(snapshot).await.expect("start gateway");
        let port = gateway.status().port;
        (gateway, port)
    }

    /// 回环请求客户端（隔离 HTTP 客户端）。
    fn client() -> reqwest::Client {
        reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build().expect("client")
    }

    /// 错误正文永不结束时，停止仍取消在途请求并返回停止错误。
    #[tokio::test]
    async fn stop_cancels_stalled_upstream_error_body() {
        let app = Router::new().route("/one/v1/chat/completions", post(|| async {
            let first = futures::stream::once(async {
                Ok::<_, std::io::Error>(Bytes::from_static(b"{\"error\":{\"message\":\""))
            });
            let body = Body::from_stream(first.chain(futures::stream::pending()));
            (StatusCode::BAD_GATEWAY, [(CONTENT_TYPE, "application/json")], body)
        }));
        let (upstream_port, upstream_task) = spawn_upstream(app).await;
        let (gateway, port) = spawn_gateway(fixture_snapshot(upstream_port, ProviderProtocol::Chat)).await;
        let request = tokio::spawn(async move {
            client().post(format!("http://127.0.0.1:{port}/v1/chat/completions"))
                .header("authorization", "Bearer gateway-secret")
                .json(&json!({"model":"one/chat"})).send().await.unwrap()
        });
        tokio::time::sleep(Duration::from_millis(100)).await;
        tokio::time::timeout(Duration::from_secs(2), gateway.stop()).await.unwrap().unwrap();
        let response = tokio::time::timeout(Duration::from_secs(2), request).await.unwrap().unwrap();
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        let body: Value = response.json().await.unwrap();
        assert_eq!(body["error"]["code"], "GATEWAY_STOPPING");
        upstream_task.abort();
    }

    /// 验证本机边界、鉴权、精确 alias 与 Chat 透传。
    #[tokio::test]
    async fn gateway_boundary_auth_and_chat_passthrough() {
        let (upstream_port, upstream_task) = spawn_upstream(Router::new().route(
            "/one/v1/chat/completions",
            post(|AxumJson(body): AxumJson<Value>| async move {
                Json(json!({ "echo": body["model"], "messages": body["messages"] }))
            }),
        )).await;
        let (gateway, port) = spawn_gateway(fixture_snapshot(upstream_port, ProviderProtocol::Chat)).await;
        let client = client();
        let url = format!("http://127.0.0.1:{port}/v1/chat/completions");
        let body = json!({ "model": "one/chat", "messages": [{ "role": "user", "content": "hi" }] });

        assert_eq!(client.get(format!("http://127.0.0.1:{port}/health")).send().await.unwrap().status(), 200);
        assert_eq!(client.post(&url).json(&body).send().await.unwrap().status(), 401);
        let cross_site = client.post(&url).header("authorization", "Bearer gateway-secret")
            .header("origin", "http://evil.example").json(&body).send().await.unwrap();
        assert_eq!(cross_site.status(), 403);
        let unknown = client.post(&url).header("authorization", "Bearer gateway-secret")
            .json(&json!({ "model": "one/chat/extra" })).send().await.unwrap();
        assert_eq!(unknown.status(), 404);
        let response = client.post(&url).header("authorization", "Bearer gateway-secret").json(&body).send().await.unwrap();
        assert_eq!(response.status(), 200);
        assert!(response.headers().get("x-buddymux-request-id").is_some());
        let value: Value = response.json().await.unwrap();
        assert_eq!(value["echo"], "family/shared");
        assert_eq!(value["messages"][0]["content"], "hi");
        gateway.stop().await.unwrap();
        upstream_task.abort();
    }

    /// 验证 Chat 工具定义、选择与工具调用 SSE 均透传。
    #[tokio::test]
    async fn chat_tool_call_request_and_response_passthrough() {
        let capture = Capture::default();
        let tool_response = "data: {\"id\":\"chatcmpl-tool\",\"object\":\"chat.completion.chunk\",\"model\":\"family/shared\",\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_write\",\"type\":\"function\",\"function\":{\"name\":\"Write\",\"arguments\":\"{\\\"file_path\\\":\\\"hello.txt\\\",\\\"content\\\":\\\"hello\\\"}\"}}]},\"finish_reason\":null}]}\n\ndata: {\"id\":\"chatcmpl-tool\",\"object\":\"chat.completion.chunk\",\"model\":\"family/shared\",\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"tool_calls\"}]}\n\ndata: [DONE]\n\n";
        let app = Router::new().route("/one/v1/chat/completions", post({
            let capture = capture.clone();
            move |AxumJson(body): AxumJson<Value>| {
                let capture = capture.clone();
                async move {
                    *capture.body.lock() = body;
                    ([(CONTENT_TYPE, HeaderValue::from_static("text/event-stream"))], tool_response)
                }
            }
        }));
        let (upstream_port, upstream_task) = spawn_upstream(app).await;
        let (gateway, port) = spawn_gateway(fixture_snapshot(upstream_port, ProviderProtocol::Chat)).await;
        let request = json!({
            "model":"one/chat","stream":true,
            "messages":[{"role":"user","content":"Create hello.txt"}],
            "tools":[{"type":"function","function":{"name":"Write","description":"Write a file","parameters":{"type":"object","properties":{"file_path":{"type":"string"},"content":{"type":"string"}},"required":["file_path","content"]}}}],
            "tool_choice":"auto","parallel_tool_calls":true
        });
        let response = client().post(format!("http://127.0.0.1:{port}/v1/chat/completions"))
            .header("authorization", "Bearer gateway-secret")
            .json(&request)
            .send().await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.text().await.unwrap(), tool_response);
        let upstream = capture.body.lock().clone();
        assert_eq!(upstream["model"], "family/shared");
        assert_eq!(upstream["tools"], request["tools"]);
        assert_eq!(upstream["tool_choice"], request["tool_choice"]);
        assert_eq!(upstream["parallel_tool_calls"], true);
        assert_eq!(upstream["messages"], request["messages"]);
        gateway.stop().await.unwrap();
        upstream_task.abort();
    }

    /// 验证 Chat SSE 字节透传、凭据注入与秘密头隔离。
    #[tokio::test]
    async fn chat_sse_passthrough_and_secret_headers() {
        let capture = Capture::default();
        let app = Router::new().route("/one/v1/chat/completions", post({
            let capture = capture.clone();
            move |headers: axum::http::HeaderMap| {
                let capture = capture.clone();
                async move {
                    *capture.user_agent.lock() = headers.get("user-agent").and_then(|value| value.to_str().ok()).unwrap_or("").into();
                    *capture.user_agent_count.lock() = headers.get_all("user-agent").iter().count();
                    *capture.secret_header.lock() = headers.get("x-secret").and_then(|value| value.to_str().ok()).unwrap_or("").into();
                    (
                        [(CONTENT_TYPE, HeaderValue::from_static("text/event-stream"))],
                        "data: 第一段\n\n: keepalive\n\ndata: [DONE]\n\n",
                    )
                }
            }
        }));
        let (upstream_port, upstream_task) = spawn_upstream(app).await;
        let mut snapshot = fixture_snapshot(upstream_port, ProviderProtocol::Chat);
        snapshot.providers[0].provider.ua_allowlist = Some(vec!["codex".into()]);
        let (gateway, port) = spawn_gateway(snapshot).await;
        let response = client().post(format!("http://127.0.0.1:{port}/v1/chat/completions"))
            .header("authorization", "Bearer gateway-secret")
            .header("user-agent", "CodeBuddy/4.12.4")
            .json(&json!({ "model": "one/chat", "stream": true }))
            .send().await.unwrap();
        assert_eq!(response.status(), 200);
        assert!(response.headers().get("x-secret").is_none());
        assert_eq!(response.text().await.unwrap(), "data: 第一段\n\n: keepalive\n\ndata: [DONE]\n\n");
        assert_eq!(*capture.user_agent.lock(), "codex_cli_rs/0.172.0");
        assert_eq!(*capture.user_agent_count.lock(), 1);
        assert_eq!(*capture.secret_header.lock(), "secret-one");
        gateway.stop().await.unwrap();
        upstream_task.abort();
    }

    /// Chat 流式用量透传：调用方主动请求后，网关原样转发选项与上游用量帧。
    #[tokio::test]
    async fn chat_stream_usage_roundtrip() {
        let capture = Capture::default();
        let app = Router::new().route("/one/v1/chat/completions", post({
            let capture = capture.clone();
            move |AxumJson(body): AxumJson<Value>| {
                let capture = capture.clone();
                async move {
                    *capture.body.lock() = body;
                    let include_usage = capture.body.lock()["stream_options"]["include_usage"] == json!(true);
                    let usage = if include_usage {
                        "data: {\"id\":\"chatcmpl-project\",\"object\":\"chat.completion.chunk\",\"model\":\"one/chat\",\"choices\":[],\"usage\":{\"prompt_tokens\":842,\"completion_tokens\":96,\"total_tokens\":938,\"prompt_tokens_details\":{\"cached_tokens\":640},\"completion_tokens_details\":{\"reasoning_tokens\":31}}}\n\n"
                    } else { "" };
                    (
                        [(CONTENT_TYPE, HeaderValue::from_static("text/event-stream"))],
                        format!("data: {{\"id\":\"chatcmpl-project\",\"object\":\"chat.completion.chunk\",\"model\":\"one/chat\",\"choices\":[{{\"index\":0,\"delta\":{{\"role\":\"assistant\",\"content\":\"BuddyMux 需要请求并透传 usage；上下文压缩依赖真实输入用量与 maxInputTokens。\"}},\"finish_reason\":null}}]}}\n\ndata: {{\"id\":\"chatcmpl-project\",\"object\":\"chat.completion.chunk\",\"model\":\"one/chat\",\"choices\":[{{\"index\":0,\"delta\":{{}},\"finish_reason\":\"stop\"}}]}}\n\n{usage}data: [DONE]\n\n"),
                    )
                }
            }
        }));
        let (upstream_port, upstream_task) = spawn_upstream(app).await;
        let (gateway, port) = spawn_gateway(fixture_snapshot(upstream_port, ProviderProtocol::Chat)).await;
        let response = client().post(format!("http://127.0.0.1:{port}/v1/chat/completions"))
            .header("authorization", "Bearer gateway-secret")
            .json(&json!({
                "model":"one/chat","stream":true,"stream_options":{"include_usage":true},
                "messages":[{"role":"user","content":"请说明 BuddyMux 如何透传流式用量，以及客户端如何使用上下文窗口。"}]
            }))
            .send().await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let text = response.text().await.unwrap();
        assert_eq!((*capture.body.lock())["stream_options"]["include_usage"], true);
        assert!(text.contains("\"prompt_tokens\":842"));
        assert!(text.contains("\"cached_tokens\":640"));
        assert!(text.contains("\"reasoning_tokens\":31"));
        gateway.stop().await.unwrap();
        upstream_task.abort();
    }

    /// 验证 Responses 请求转换与非流式响应回转。
    #[tokio::test]
    async fn responses_request_and_json_response_roundtrip() {
        let capture = Capture::default();
        let app = Router::new().route("/one/v1/responses", post({
            let capture = capture.clone();
            move |uri: Uri, AxumJson(body): AxumJson<Value>| {
                let capture = capture.clone();
                async move {
                    *capture.path.lock() = uri.path().to_owned();
                    *capture.body.lock() = body;
                    Json(json!({
                        "id": "resp_1", "created_at": 1700000000, "status": "completed",
                        "output": [{ "type": "message", "content": [{ "type": "output_text", "text": "来自 Responses" }] }],
                        "usage": { "input_tokens": 3, "output_tokens": 2, "total_tokens": 5 },
                    }))
                }
            }
        }));
        let (upstream_port, upstream_task) = spawn_upstream(app).await;
        let (gateway, port) = spawn_gateway(fixture_snapshot(upstream_port, ProviderProtocol::Responses)).await;
        let response = client().post(format!("http://127.0.0.1:{port}/v1/chat/completions"))
            .header("authorization", "Bearer gateway-secret")
            .json(&json!({
                "model": "one/chat",
                "messages": [{ "role": "system", "content": "规则" }, { "role": "user", "content": "你好" }],
                "max_tokens": 50,
            }))
            .send().await.unwrap();
        assert_eq!(response.status(), 200);
        let value: Value = response.json().await.unwrap();
        assert_eq!(value["model"], "one/chat");
        assert_eq!(value["choices"][0]["message"]["content"], "来自 Responses");
        assert_eq!(value["usage"]["prompt_tokens"], 3);
        assert_eq!(*capture.path.lock(), "/one/v1/responses");
        assert_eq!((*capture.body.lock())["model"], "family/shared");
        assert_eq!((*capture.body.lock())["instructions"], "规则");
        assert_eq!((*capture.body.lock())["max_output_tokens"], 50);
        assert!((*capture.body.lock()).get("messages").is_none());
        gateway.stop().await.unwrap();
        upstream_task.abort();
    }

    /// 验证 Responses SSE 转换、空输出、未完成与首字节后失败断连。
    #[tokio::test]
    async fn responses_stream_success_and_failure_semantics() {
        let app = Router::new().route("/one/v1/responses", post(|AxumJson(body): AxumJson<Value>| async move {
            let content = body["input"][0]["content"].as_str().unwrap_or("");
            match content {
                "failed" => (
                    [(CONTENT_TYPE, HeaderValue::from_static("text/event-stream"))],
                    "data: {\"type\":\"response.output_text.delta\",\"delta\":\"private-answer\"}\n\n".to_owned()
                        + "data: {\"type\":\"response.failed\",\"message\":\"private-error\"}\n\n",
                ),
                _ => {
                    let frames = match content {
                        "final-only" => "data: {\"type\":\"response.completed\",\"response\":{\"output\":[{\"type\":\"message\",\"content\":[{\"type\":\"output_text\",\"text\":\"最终正文\"}]}]}}\n\n".to_owned(),
                        "empty" => "data: {\"type\":\"response.completed\",\"response\":{\"output\":[]}}\n\n".to_owned(),
                        "no-terminal" => "data: {\"type\":\"response.created\",\"debug\":\"keepalive\"}\n\n".to_owned(),
                        _ => "data: {\"type\":\"response.output_text.delta\",\"delta\":\"你\"}\n\n".to_owned()
                            + "data: {\"type\":\"response.completed\"}\n\n",
                    };
                    ([(CONTENT_TYPE, HeaderValue::from_static("text/event-stream"))], frames)
                }
            }
        }));
        let (upstream_port, upstream_task) = spawn_upstream(app).await;
        let (gateway, port) = spawn_gateway(fixture_snapshot(upstream_port, ProviderProtocol::Responses)).await;
        let url = format!("http://127.0.0.1:{port}/v1/chat/completions");
        let send = |content: &str| {
            let url = url.clone();
            let content = content.to_owned();
            let client = client();
            async move {
                client.post(url).header("authorization", "Bearer gateway-secret")
                    .json(&json!({ "model": "one/chat", "stream": true, "messages": [{ "role": "user", "content": content }] }))
                    .send().await.unwrap()
            }
        };
        let ok = send("ok").await;
        assert_eq!(ok.status(), 200);
        let text = ok.text().await.unwrap();
        assert!(text.contains("\"content\":\"你\""));
        assert!(text.ends_with("data: [DONE]\n\n"));
        let final_only = send("final-only").await.text().await.unwrap();
        assert!(final_only.contains("\"content\":\"最终正文\""));
        for (content, code) in [("empty", "UPSTREAM_EMPTY_OUTPUT"), ("no-terminal", "UPSTREAM_STREAM_INCOMPLETE")] {
            let response = send(content).await;
            assert_eq!(response.status(), 502);
            let error: Value = response.json().await.unwrap();
            assert_eq!(error["error"]["code"], code);
        }
        let failed = send("failed").await;
        assert_eq!(failed.status(), 200);
        assert!(failed.text().await.is_err());
        gateway.stop().await.unwrap();
        upstream_task.abort();
    }

    /// Responses 用量 HTTP 闭环：只读取下游 Chat 开关，不把 Chat 字段发给 Responses 上游。
    #[tokio::test]
    async fn responses_usage_option_controls_only_downstream_chat_frame() {
        let capture = Capture::default();
        let app = Router::new().route("/one/v1/responses", post({
            let capture = capture.clone();
            move |AxumJson(body): AxumJson<Value>| {
                let capture = capture.clone();
                async move {
                    *capture.body.lock() = body;
                    (
                        [(CONTENT_TYPE, HeaderValue::from_static("text/event-stream"))],
                        "data: {\"type\":\"response.output_text.delta\",\"delta\":\"正文\"}\n\n".to_owned()
                            + "data: {\"type\":\"response.completed\",\"response\":{\"usage\":{\"input_tokens\":8,\"output_tokens\":2,\"total_tokens\":10}}}\n\n",
                    )
                }
            }
        }));
        let (upstream_port, upstream_task) = spawn_upstream(app).await;
        let (gateway, port) = spawn_gateway(fixture_snapshot(upstream_port, ProviderProtocol::Responses)).await;
        let url = format!("http://127.0.0.1:{port}/v1/chat/completions");
        for (include_usage, expect_usage) in [(true, true), (false, false)] {
            let response = client().post(&url).header("authorization", "Bearer gateway-secret")
                .json(&json!({
                    "model":"one/chat","stream":true,
                    "stream_options":{"include_usage":include_usage},
                    "messages":[{"role":"user","content":"检查 Responses 用量开关"}]
                }))
                .send().await.unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            let text = response.text().await.unwrap();
            assert_eq!(text.contains("\"choices\":[]"), expect_usage);
            assert_eq!(text.contains("\"prompt_tokens\":8"), expect_usage);
            assert!((*capture.body.lock()).get("stream_options").is_none());
        }
        gateway.stop().await.unwrap();
        upstream_task.abort();
    }

    /// 验证停止时拒绝新请求并取消在途流式响应。
    #[tokio::test]
    async fn stop_rejects_and_aborts_active_stream() {
        let app = Router::new().route("/one/v1/chat/completions", post(|| async {
            let source = futures::stream::unfold(0u8, |state| async move {
                if state == 0 {
                    Some((Ok::<Bytes, std::io::Error>(Bytes::from_static(b"data: first\n\n")), 1u8))
                } else {
                    tokio::time::sleep(Duration::from_secs(10)).await;
                    Some((Ok(Bytes::new()), 1u8))
                }
            });
            let mut response = Response::new(Body::from_stream(source));
            response.headers_mut().insert(CONTENT_TYPE, HeaderValue::from_static("text/event-stream"));
            response
        }));
        let (upstream_port, upstream_task) = spawn_upstream(app).await;
        let (gateway, port) = spawn_gateway(fixture_snapshot(upstream_port, ProviderProtocol::Chat)).await;
        let client = client();
        let url = format!("http://127.0.0.1:{port}/v1/chat/completions");
        let response = client.post(&url).header("authorization", "Bearer gateway-secret")
            .json(&json!({ "model": "one/chat", "stream": true }))
            .send().await.unwrap();
        assert_eq!(response.status(), 200);
        let body_task = tokio::spawn(async move { response.text().await });
        gateway.stop().await.unwrap();
        let body = body_task.await.unwrap();
        assert!(body.is_err() || body.unwrap().is_empty());
        match client.get(format!("http://127.0.0.1:{port}/health")).send().await {
            Ok(response) => assert!(!response.status().is_success(), "停止后的网关不得继续提供健康服务"),
            Err(_) => {}
        }
        upstream_task.abort();
    }
}
