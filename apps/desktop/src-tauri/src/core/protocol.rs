//! OpenAI Responses / Chat Completions 双向协议转换（协议转换器）。
//! 行为逐项对齐旧版 `apps/gateway/src/protocol.ts`：只改写白名单字段，失败事件按 502 分类。
use super::models::ProviderProtocol;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use thiserror::Error;

/// 协议或上游生成失败（协议失败）：HTTP 网关对外错误载荷。
#[derive(Debug, Clone, Error)]
#[error("{message}")]
pub struct ProtocolError {
    pub code: &'static str,
    pub message: String,
    pub status: u16,
}

impl ProtocolError {
    /// 构造协议失败（构造失败）。
    pub fn new(code: &'static str, message: impl Into<String>, status: u16) -> Self {
        Self { code, message: message.into(), status }
    }

    /// 上游响应格式无效（上游协议失败）。
    pub fn upstream_protocol(message: &'static str) -> Self {
        Self::new("UPSTREAM_PROTOCOL_ERROR", message, 502)
    }

    /// 上游生成失败（生成失败）。
    pub fn generation_failed() -> Self {
        Self::new("UPSTREAM_GENERATION_FAILED", "上游接受了请求，但生成失败", 502)
    }

    /// 上游空输出（空输出失败）。
    pub fn empty_output() -> Self {
        Self::new("UPSTREAM_EMPTY_OUTPUT", "上游没有返回可显示的正文或工具调用", 502)
    }
}

type ProtoResult<T> = Result<T, ProtocolError>;

/// 上游路径（协议路径）：chat 用 chat/completions，responses 用 responses。
pub fn upstream_path(protocol: ProviderProtocol) -> &'static str {
    match protocol {
        ProviderProtocol::Chat => "/chat/completions",
        ProviderProtocol::Responses => "/responses",
    }
}

/// 兼容内核错误到协议失败（内核错误转换）。
pub fn from_app_error(error: super::errors::AppError) -> ProtocolError {
    use super::errors::AppError;
    match error {
        AppError::NotFound => ProtocolError::new("ROUTE_NOT_FOUND", "模型路由不存在", 404),
        AppError::OperationFailed | AppError::CredentialStoreUnavailable => ProtocolError::new("UPSTREAM_UNAVAILABLE", "上游暂不可用", 502),
        AppError::CredentialsMissing => ProtocolError::new("CREDENTIALS_MISSING", "Provider 凭据缺失", 409),
        AppError::InvalidInput => ProtocolError::new("INVALID_REQUEST", "请求格式无效", 400),
        AppError::DiscoveryEndpointChanged => ProtocolError::new("DISCOVERY_ENDPOINT_CHANGED", "Provider 端点已变化", 409),
        _ => ProtocolError::new("GATEWAY_ERROR", "网关请求失败", 500),
    }
}

/// 取对象（对象读取），非对象返回空映射。
fn object(value: &Value) -> Option<&Map<String, Value>> {
    value.as_object()
}

/// 取对象字段（字段对象读取）。
fn object_at<'a>(map: &'a Map<String, Value>, key: &str) -> Option<&'a Map<String, Value>> {
    map.get(key).and_then(Value::as_object)
}

/// 取字符串（文本读取），非字符串为空串。
fn text(value: Option<&Value>) -> String {
    value.and_then(Value::as_str).unwrap_or_default().to_owned()
}

/// 汇总文本片段（文本片段聚合），兼容字符串、text/input_text/output_text 块。
fn text_parts(value: Option<&Value>) -> String {
    match value {
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(object)
            .filter(|part| matches!(text(part.get("type")).as_str(), "text" | "input_text" | "output_text"))
            .map(|part| text(part.get("text")))
            .collect(),
        other => text(other),
    }
}

/// Chat content 块转 Responses input 块（输入内容转换）。
fn to_input_content(value: Option<&Value>) -> Value {
    let Some(Value::Array(parts)) = value else { return value.cloned().unwrap_or(Value::Null); };
    Value::Array(parts.iter().map(|part| {
        let Some(item) = object(part) else { return part.clone(); };
        match text(item.get("type")).as_str() {
            "text" => json!({ "type": "input_text", "text": text(item.get("text")) }),
            "image_url" if object_at(item, "image_url").is_some() => {
                let image = object_at(item, "image_url").expect("checked");
                let detail = text(image.get("detail"));
                json!({ "type": "input_image", "image_url": text(image.get("url")), "detail": if detail.is_empty() { "auto" } else { &detail } })
            }
            "file" if object_at(item, "file").is_some() => {
                let file = object_at(item, "file").expect("checked");
                let mut result = Map::new();
                result.insert("type".into(), Value::String("input_file".into()));
                for key in ["file_id", "filename", "file_data"] {
                    if let Some(entry) = file.get(key).filter(|value| !value.is_null()) {
                        result.insert(key.into(), entry.clone());
                    }
                }
                Value::Object(result)
            }
            _ => part.clone(),
        }
    }).collect())
}

/// 判断是否全部为 input_text 块（工具输出形状判定）。
fn all_input_text(value: &Value) -> bool {
    value.as_array().is_some_and(|items| items.iter().all(|item| {
        object(item).and_then(|part| part.get("type")).and_then(Value::as_str) == Some("input_text")
    }))
}

/// 下游 Chat 请求转上游协议请求（请求转换器）。
pub fn convert_request(protocol: ProviderProtocol, body: &Map<String, Value>, upstream_model_id: &str) -> Value {
    if protocol == ProviderProtocol::Chat {
        let mut result = Value::Object(body.clone());
        result["model"] = Value::String(upstream_model_id.into());
        return result;
    }

    let messages = body.get("messages").and_then(Value::as_array).into_iter().flatten().filter_map(object);
    let mut instructions: Vec<String> = Vec::new();
    let mut input: Vec<Value> = Vec::new();
    for message in messages {
        let role = text(message.get("role"));
        match role.as_str() {
            "system" | "developer" => {
                let instruction = text_parts(message.get("content"));
                if !instruction.is_empty() { instructions.push(instruction); }
            }
            "tool" => {
                let content = to_input_content(message.get("content"));
                let output = if content.is_array() && !all_input_text(&content) { content } else { Value::String(text_parts(message.get("content"))) };
                input.push(json!({ "type": "function_call_output", "call_id": text(message.get("tool_call_id")), "output": output }));
            }
            "assistant" => {
                let content = text_parts(message.get("content"));
                if !content.is_empty() { input.push(json!({ "role": "assistant", "content": content })); }
                if let Some(calls) = message.get("tool_calls").and_then(Value::as_array) {
                    for call in calls.iter().filter_map(object) {
                        let function = object_at(call, "function");
                        input.push(json!({
                            "type": "function_call",
                            "call_id": text(call.get("id")),
                            "name": text(function.and_then(|item| item.get("name"))),
                            "arguments": text(function.and_then(|item| item.get("arguments"))),
                        }));
                    }
                }
            }
            _ => input.push(json!({ "role": role, "content": to_input_content(message.get("content")) })),
        }
    }

    let tools = body.get("tools").and_then(Value::as_array).map(|items| items.iter().map(|item| {
        let Some(entry) = object(item) else { return item.clone(); };
        if text(entry.get("type")) != "function" {
            return item.clone();
        }
        let Some(function) = object_at(entry, "function") else { return item.clone(); };
        let parameters = function.get("parameters").filter(|value| !value.is_null()).cloned()
            .unwrap_or_else(|| json!({ "type": "object", "properties": {} }));
        json!({
            "type": "function",
            "name": text(function.get("name")),
            "description": text(function.get("description")),
            "parameters": parameters,
            "strict": function.get("strict") == Some(&Value::Bool(true)),
        })
    }).collect::<Vec<_>>());
    let mut result = Map::new();
    result.insert("model".into(), Value::String(upstream_model_id.into()));
    if !instructions.is_empty() { result.insert("instructions".into(), Value::String(instructions.join("\n"))); }
    result.insert("input".into(), Value::Array(input));
    if let Some(tools) = tools.filter(|items| !items.is_empty()) { result.insert("tools".into(), Value::Array(tools)); }

    if let Some(choice) = body.get("tool_choice") {
        let converted = object(choice)
            .filter(|entry| text(entry.get("type")) == "function")
            .and_then(|entry| object_at(entry, "function"))
            .map(|function| json!({ "type": "function", "name": text(function.get("name")) }))
            .unwrap_or_else(|| choice.clone());
        result.insert("tool_choice".into(), converted);
    }
    for (key, source) in [
        ("parallel_tool_calls", "parallel_tool_calls"),
        ("store", "store"),
        ("temperature", "temperature"),
        ("top_p", "top_p"),
    ] {
        if body.get(source).is_some_and(Value::is_boolean) || (matches!(key, "temperature" | "top_p") && body.get(source).is_some_and(Value::is_number)) {
            result.insert(key.into(), body[source].clone());
        }
    }
    if body.get("stream") == Some(&Value::Bool(true)) { result.insert("stream".into(), Value::Bool(true)); }
    for source in ["max_tokens", "max_completion_tokens"] {
        if let Some(value) = body.get(source).filter(|value| value.is_number()) {
            result.insert("max_output_tokens".into(), value.clone());
        }
    }
    if let Some(format) = object_at(body, "response_format") {
        match text(format.get("type")).as_str() {
            "json_schema" => {
                let schema = object_at(format, "json_schema");
                let mut spec = Map::new();
                spec.insert("type".into(), Value::String("json_schema".into()));
                for key in ["name", "schema"] {
                    if let Some(value) = schema.and_then(|item| item.get(key)).filter(|value| !value.is_null()) { spec.insert(key.into(), value.clone()); }
                }
                if let Some(description) = schema.and_then(|item| item.get("description")).and_then(Value::as_str) { spec.insert("description".into(), Value::String(description.into())); }
                spec.insert("strict".into(), Value::Bool(schema.and_then(|item| item.get("strict")) == Some(&Value::Bool(true))));
                result.insert("text".into(), json!({ "format": Value::Object(spec) }));
            }
            "text" | "json_object" => {
                let kind = text(format.get("type"));
                result.insert("text".into(), json!({ "format": { "type": kind } }));
            }
            _ => {}
        }
    }
    if let Some(metadata) = body.get("metadata").filter(|value| value.is_object()) { result.insert("metadata".into(), metadata.clone()); }
    let effort = body.get("reasoning_effort").and_then(Value::as_str)
        .map(str::to_owned)
        .or_else(|| object_at(body, "reasoning").map(|value| text(value.get("effort"))))
        .unwrap_or_default();
    if ["none", "minimal", "low", "medium", "high", "xhigh"].contains(&effort.as_str()) {
        result.insert("reasoning".into(), json!({ "effort": effort }));
    }
    Value::Object(result)
}

/// 上游输出聚合（响应输出聚合）：正文、拒答与工具调用。
#[derive(Default)]
struct ResponseOutput {
    content: String,
    refusal: String,
    tool_calls: Vec<Value>,
}

/// 聚合 Responses output（输出聚合器）。
fn response_output(payload: &Value) -> ResponseOutput {
    let mut result = ResponseOutput::default();
    let Some(items) = payload.get("output").and_then(Value::as_array) else { return result; };
    for item in items.iter().filter_map(object) {
        if text(item.get("type")) == "message" {
            if let Some(parts) = item.get("content").and_then(Value::as_array) {
                for part in parts.iter().filter_map(object) {
                    match text(part.get("type")).as_str() {
                        "output_text" => result.content.push_str(&text(part.get("text"))),
                        "refusal" => result.refusal.push_str(&text(part.get("refusal"))),
                        _ => {}
                    }
                }
            }
        } else if text(item.get("type")) == "function_call" {
            let call_id = text(item.get("call_id"));
            let name = text(item.get("name"));
            if !call_id.is_empty() && !name.is_empty() {
                result.tool_calls.push(json!({
                    "id": call_id,
                    "type": "function",
                    "function": { "name": name, "arguments": text(item.get("arguments")) },
                }));
            }
        }
    }
    result
}

/// 判定 Chat finish_reason（终止原因判定）：失败与 incomplete 分类为 502。
fn response_finish_reason(payload: &Value, has_tools: bool, incomplete: bool) -> ProtoResult<String> {
    if let Some(entry) = object(payload) {
        let status = text(entry.get("status"));
        if status == "failed" || status == "cancelled" || entry.get("error").is_some_and(|value| !value.is_null()) {
            return Err(ProtocolError::generation_failed());
        }
        if incomplete || status == "incomplete" {
            let reason = object_at(entry, "incomplete_details").map(|value| text(value.get("reason"))).unwrap_or_default();
            return match reason.as_str() {
                "max_output_tokens" => Ok("length".into()),
                "content_filter" => Ok("content_filter".into()),
                _ => Err(ProtocolError::new("UPSTREAM_GENERATION_FAILED", "上游未完成生成", 502)),
            };
        }
    } else if incomplete {
        return Err(ProtocolError::new("UPSTREAM_GENERATION_FAILED", "上游未完成生成", 502));
    }
    Ok(if has_tools { "tool_calls" } else { "stop" }.into())
}

/// 当前 Unix 秒（响应创建时间）。
fn now_seconds() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|value| value.as_secs() as i64).unwrap_or_default()
}

/// 读取非负 Token 数（用量读取）：缺失或非法值不参与合并。
fn usage_number(value: Option<&Value>) -> Option<i64> {
    value.and_then(Value::as_i64).filter(|number| *number >= 0)
}

/// 读取首个有效 Token 数（用量别名读取）。
fn first_usage_number<'a>(usage: Option<&'a Map<String, Value>>, names: &[&str]) -> Option<i64> {
    usage.and_then(|usage| names.iter().find_map(|name| usage_number(usage.get(*name))))
}

/// Responses 用量转 Chat 用量（用量转换器）：保留缓存命中、缓存写入与思考 Token。
fn chat_usage(value: Option<&Value>) -> Option<Value> {
    let usage = value.and_then(Value::as_object);
    usage?;
    let input_details = usage.and_then(|usage| object_at(usage, "input_tokens_details"));
    let prompt_details = usage.and_then(|usage| object_at(usage, "prompt_tokens_details"));
    let output_details = usage.and_then(|usage| object_at(usage, "output_tokens_details"));
    let completion_details = usage.and_then(|usage| object_at(usage, "completion_tokens_details"));
    let input = first_usage_number(usage, &["input_tokens", "prompt_tokens", "inputTokens"]);
    let output = first_usage_number(usage, &["output_tokens", "completion_tokens", "outputTokens"]);
    let total = first_usage_number(usage, &["total_tokens", "totalTokens"])
        .or_else(|| match (input, output) { (Some(input), Some(output)) => Some(input.saturating_add(output)), _ => None });
    let cached = first_usage_number(usage, &["prompt_cache_hit_tokens", "cachedInputTokens", "cache_read_input_tokens"])
        .or_else(|| first_usage_number(input_details, &["cached_tokens", "cache_read_input_tokens"]))
        .or_else(|| first_usage_number(prompt_details, &["cached_tokens"]));
    let cache_write = first_usage_number(usage, &["prompt_cache_write_tokens", "cache_creation_input_tokens", "cache_write_input_tokens"])
        .or_else(|| first_usage_number(input_details, &["cache_creation_input_tokens", "cache_write_tokens"]))
        .or_else(|| first_usage_number(prompt_details, &["cache_creation_input_tokens", "cache_write_tokens"]));
    let thinking = first_usage_number(usage, &["completion_thinking_tokens", "thinking_tokens", "reasoning_tokens"])
        .or_else(|| first_usage_number(output_details, &["reasoning_tokens", "thinking_tokens"]))
        .or_else(|| first_usage_number(completion_details, &["reasoning_tokens"]));
    let mut result = Map::new();
    for (key, count) in [("prompt_tokens", input), ("completion_tokens", output), ("total_tokens", total)] {
        if let Some(count) = count { result.insert(key.into(), json!(count)); }
    }
    if let Some(cached) = cached {
        result.insert("prompt_tokens_details".into(), json!({ "cached_tokens": cached }));
        result.insert("prompt_cache_hit_tokens".into(), json!(cached));
    }
    if let Some(cache_write) = cache_write { result.insert("prompt_cache_write_tokens".into(), json!(cache_write)); }
    if let Some(thinking) = thinking {
        result.insert("completion_tokens_details".into(), json!({ "reasoning_tokens": thinking }));
        result.insert("completion_thinking_tokens".into(), json!(thinking));
    }
    if let Some(usage) = usage {
        for key in ["credit", "model_calls"] {
            if let Some(value) = usage.get(key).filter(|value| !value.is_null()) { result.insert(key.into(), value.clone()); }
        }
    }
    (!result.is_empty()).then_some(Value::Object(result))
}

/// 上游 Responses 非流式响应转 Chat 响应（响应转换器）。
pub fn convert_response(protocol: ProviderProtocol, payload: &Value, alias: &str) -> ProtoResult<Value> {
    if protocol == ProviderProtocol::Chat { return Ok(payload.clone()); }
    if !payload.is_object() { return Err(ProtocolError::upstream_protocol("上游响应格式无效")); }
    let output = response_output(payload);
    let finish_reason = response_finish_reason(payload, !output.tool_calls.is_empty(), false)?;
    if !payload.get("output").is_some_and(Value::is_array) {
        return Err(ProtocolError::upstream_protocol("上游响应缺少 Responses output"));
    }
    if output.content.is_empty() && output.refusal.is_empty() && output.tool_calls.is_empty() && finish_reason == "stop" {
        return Err(ProtocolError::empty_output());
    }
    let usage = payload.get("usage");
    let mut message = Map::new();
    message.insert("role".into(), Value::String("assistant".into()));
    message.insert("content".into(), if output.content.is_empty() { Value::Null } else { Value::String(output.content) });
    if !output.refusal.is_empty() { message.insert("refusal".into(), Value::String(output.refusal)); }
    if !output.tool_calls.is_empty() { message.insert("tool_calls".into(), Value::Array(output.tool_calls)); }
    let mut response = json!({
        "id": if text(payload.get("id")).is_empty() { "chatcmpl-buddymux".to_owned() } else { text(payload.get("id")) },
        "object": "chat.completion",
        "created": payload.get("created_at").and_then(Value::as_i64).unwrap_or_else(now_seconds),
        "model": alias,
        "choices": [{ "index": 0, "message": Value::Object(message), "finish_reason": finish_reason }],
    });
    if let Some(usage) = chat_usage(usage) { response["usage"] = usage; }
    Ok(response)
}

/// 工具增量状态（工具流状态）：索引、调用 ID 与是否已发参数。
#[derive(Clone)]
struct ToolState {
    index: usize,
    id: String,
    sent_arguments: bool,
}

/// Responses SSE 转 Chat chunk 的转换器状态（流式转换器）。
#[derive(Default)]
struct StreamConverter {
    finished: bool,
    sent_role: bool,
    sent_content: bool,
    sent_refusal: bool,
    tools: BTreeMap<String, ToolState>,
    tool_count: usize,
    response_id: String,
    created: i64,
    alias: String,
    // 下游是否请求流式用量。
    include_stream_usage: bool,
}

impl StreamConverter {
    /// 创建流式转换器（构造转换器）。
    fn new(alias: &str, include_stream_usage: bool) -> Self {
        Self { response_id: "chatcmpl-buddymux".into(), created: now_seconds(), alias: alias.into(), include_stream_usage, ..Default::default() }
    }

    /// 生成 Chat chunk 帧（流式帧构造）。
    fn frame(&self, delta: Value, finish_reason: Option<&str>) -> String {
        let payload = json!({
            "id": self.response_id,
            "object": "chat.completion.chunk",
            "created": self.created,
            "model": self.alias,
            "choices": [{ "index": 0, "delta": delta, "finish_reason": finish_reason }],
        });
        format!("data: {payload}\n\n")
    }

    /// 首帧补 assistant role（角色帧补齐）。
    fn with_role(&mut self, mut frames: Vec<String>) -> Vec<String> {
        if self.sent_role { return frames; }
        self.sent_role = true;
        frames.insert(0, self.frame(json!({ "role": "assistant", "content": "" }), None));
        frames
    }

    /// 登记工具调用（工具调用登记）。
    fn add_tool(&mut self, call_id: String, name: String, arguments: String) -> (String, ToolState) {
        let state = ToolState { index: self.tool_count, id: call_id.clone(), sent_arguments: !arguments.is_empty() };
        self.tool_count += 1;
        let frame = self.frame(json!({ "tool_calls": [{ "index": state.index, "id": call_id, "type": "function", "function": { "name": name, "arguments": arguments } }] }), None);
        (frame, state)
    }

    /// 转换单条 SSE 事件（事件转换）。
    fn convert_event(&mut self, raw: &str, event_name: &str, terminal: &mut dyn FnMut(&str)) -> ProtoResult<Vec<String>> {
        if raw.is_empty() || raw == "[DONE]" || self.finished { return Ok(Vec::new()); }
        let event: Value = serde_json::from_str(raw).map_err(|_| ProtocolError::upstream_protocol("上游 SSE 事件不是有效 JSON"))?;
        if !event.is_object() { return Err(ProtocolError::upstream_protocol("上游 SSE 事件格式无效")); }
        let kind = {
            let value = text(event.get("type"));
            if value.is_empty() { event_name.to_owned() } else { value }
        };
        if !self.sent_role {
            if let Some(response) = object_at(event.as_object().expect("checked"), "response") {
                let id = text(response.get("id"));
                if !id.is_empty() { self.response_id = id; }
                if let Some(created) = response.get("created_at").and_then(Value::as_i64) { self.created = created; }
            }
        }
        match kind.as_str() {
            "error" | "response.failed" | "response.cancelled" => return Err(ProtocolError::generation_failed()),
            "response.output_item.added" => {
                let Some(item) = object_at(event.as_object().expect("checked"), "item") else { return Ok(Vec::new()); };
                if text(item.get("type")) != "function_call" { return Ok(Vec::new()); }
                let item_id = text(item.get("id"));
                let call_id = text(item.get("call_id"));
                let name = text(item.get("name"));
                if item_id.is_empty() || call_id.is_empty() || name.is_empty() || self.tools.contains_key(&item_id) { return Ok(Vec::new()); }
                let (output, state) = self.add_tool(call_id, name, text(item.get("arguments")));
                self.tools.insert(item_id, state);
                return Ok(self.with_role(vec![output]));
            }
            "response.output_text.delta" | "response.refusal.delta" => {
                let Some(delta) = event.get("delta").and_then(Value::as_str).filter(|value| !value.is_empty()) else { return Ok(Vec::new()); };
                let key = if kind == "response.refusal.delta" { "refusal" } else { "content" };
                if kind == "response.refusal.delta" { self.sent_refusal = true; } else { self.sent_content = true; }
                let mut patch = Map::new();
                patch.insert(key.into(), Value::String(delta.into()));
                return Ok(self.with_role(vec![self.frame(Value::Object(patch), None)]));
            }
            "response.function_call_arguments.delta" => {
                let Some(delta) = event.get("delta").and_then(Value::as_str).filter(|value| !value.is_empty()) else { return Ok(Vec::new()); };
                let item_id = text(event.get("item_id"));
                let Some(state) = self.tools.get_mut(&item_id) else { return Ok(Vec::new()); };
                state.sent_arguments = true;
                let index = state.index;
                return Ok(vec![self.frame(json!({ "tool_calls": [{ "index": index, "function": { "arguments": delta } }] }), None)]);
            }
            "response.completed" | "response.incomplete" => {}
            _ => return Ok(Vec::new()),
        }

        let response = event.get("response").unwrap_or(&Value::Null);
        let output = response_output(response);
        let reason = response_finish_reason(response, self.tool_count > 0 || !output.tool_calls.is_empty(), kind == "response.incomplete")?;
        let mut frames = Vec::new();
        if !self.sent_content && !output.content.is_empty() {
            self.sent_content = true;
            frames.push(self.frame(json!({ "content": output.content }), None));
        }
        if !self.sent_refusal && !output.refusal.is_empty() {
            self.sent_refusal = true;
            frames.push(self.frame(json!({ "refusal": output.refusal }), None));
        }
        for call in &output.tool_calls {
            let call_id = text(call.get("id"));
            let arguments = text(call.get("function").and_then(|item| item.get("arguments")));
            let found = self.tools.values().find(|state| state.id == call_id).cloned();
            match found {
                None => frames.push(self.add_tool(call_id, text(call.get("function").and_then(|item| item.get("name"))), arguments).0),
                Some(state) if !state.sent_arguments && !arguments.is_empty() => frames.push(self.frame(json!({ "tool_calls": [{ "index": state.index, "function": { "arguments": arguments } }] }), None)),
                Some(_) => {}
            }
        }
        if !self.sent_content && !self.sent_refusal && self.tool_count == 0 && reason == "stop" {
            return Err(ProtocolError::empty_output());
        }
        self.finished = true;
        terminal(&reason);
        frames.push(self.frame(json!({}), Some(&reason)));
        if self.include_stream_usage {
            if let Some(usage) = chat_usage(response.get("usage")) {
                let payload = json!({
                    "id": self.response_id,
                    "object": "chat.completion.chunk",
                    "created": self.created,
                    "model": self.alias,
                    "choices": [],
                    "usage": usage,
                });
                frames.push(format!("data: {payload}\n\n"));
            }
        }
        frames.push("data: [DONE]\n\n".into());
        Ok(self.with_role(frames))
    }
}

/// 增量 UTF-8 解码器（流式解码器）：跨 chunk 保留半个字符，非法字节替换 U+FFFD。
#[derive(Default)]
struct Utf8Decoder {
    pending: Vec<u8>,
}

impl Utf8Decoder {
    /// 追加字节并输出可解文本（增量解码）。
    fn push(&mut self, chunk: &[u8]) -> String {
        self.pending.extend_from_slice(chunk);
        let mut output = String::new();
        loop {
            match std::str::from_utf8(&self.pending) {
                Ok(value) => {
                    output.push_str(value);
                    self.pending.clear();
                    return output;
                }
                Err(error) => {
                    let valid = error.valid_up_to();
                    if valid > 0 {
                        output.push_str(std::str::from_utf8(&self.pending[..valid]).expect("valid prefix"));
                        self.pending.drain(..valid);
                    }
                    match error.error_len() {
                        Some(length) => {
                            output.push('\u{FFFD}');
                            self.pending.drain(..length);
                        }
                        None => return output,
                    }
                }
            }
        }
    }
}

/// SSE 解析与转换状态（SSE 流转换器）。
struct ResponsesStream {
    decoder: Utf8Decoder,
    buffer: String,
    event_name: String,
    data: Vec<String>,
    data_length: usize,
    converter: StreamConverter,
    terminal: Box<dyn FnMut(&str) + Send>,
    pending_error: Option<ProtocolError>,
}

const MAX_EVENT_LENGTH: usize = 8 * 1024 * 1024;

impl ResponsesStream {
    /// 创建 SSE 流转换器（构造流转换器）。
    fn new(alias: &str, include_stream_usage: bool, terminal: Box<dyn FnMut(&str) + Send>) -> Self {
        Self {
            decoder: Utf8Decoder::default(),
            buffer: String::new(),
            event_name: String::new(),
            data: Vec::new(),
            data_length: 0,
            converter: StreamConverter::new(alias, include_stream_usage),
            terminal,
            pending_error: None,
        }
    }

    /// 取出延迟错误（延迟错误读取）。
    fn take_error(&mut self) -> Option<ProtocolError> {
        self.pending_error.take()
    }

    /// 推送上游字节，返回可下发的 Chat chunk 文本（字节转换）。
    fn push(&mut self, chunk: &[u8]) -> ProtoResult<Vec<String>> {
        if let Some(error) = self.pending_error.take() { return Err(error); }
        if self.converter.finished { return Ok(Vec::new()); }
        self.buffer.push_str(&self.decoder.push(chunk));
        let mut output = Vec::new();
        let mut start = 0;
        while let Some(relative) = self.buffer[start..].find('\n') {
            let end = start + relative;
            if self.buffer[start..end].chars().count() > MAX_EVENT_LENGTH {
                return Err(ProtocolError::upstream_protocol("上游 SSE 事件过大"));
            }
            let line = self.buffer[start..end].strip_suffix('\r').unwrap_or(&self.buffer[start..end]).to_owned();
            start = end + 1;
            if line.is_empty() {
                let raw = self.data.join("\n");
                let name = std::mem::take(&mut self.event_name);
                self.data.clear();
                self.data_length = 0;
                match self.converter.convert_event(&raw, &name, &mut *self.terminal) {
                    Ok(frames) => output.extend(frames),
                    Err(error) => {
                        self.pending_error = Some(error);
                        self.buffer = self.buffer[start..].to_owned();
                        return Ok(output);
                    }
                }
                if self.converter.finished {
                    self.buffer.clear();
                    return Ok(output);
                }
            } else if let Some(value) = line.strip_prefix("data:") {
                self.data_length += line.chars().count();
                if self.data_length > MAX_EVENT_LENGTH { return Err(ProtocolError::upstream_protocol("上游 SSE 事件过大")); }
                self.data.push(value.strip_prefix(' ').unwrap_or(value).to_owned());
            } else if let Some(value) = line.strip_prefix("event:") {
                self.event_name = value.trim().to_owned();
            }
        }
        self.buffer = self.buffer[start..].to_owned();
        if self.buffer.chars().count() > MAX_EVENT_LENGTH { return Err(ProtocolError::upstream_protocol("上游 SSE 事件过大")); }
        Ok(output)
    }

    /// 上游流结束：未完成生成视为失败（流结束检查）。
    fn finish(mut self) -> ProtoResult<Vec<String>> {
        if let Some(error) = self.pending_error.take() { return Err(error); }
        if self.converter.finished { return Ok(Vec::new()); }
        self.converter.finished = true;
        Err(ProtocolError::new("UPSTREAM_STREAM_INCOMPLETE", "上游 SSE 在生成完成前结束", 502))
    }
}

/// 将上游 Responses SSE 字节流转成 Chat chunk 字节流（流式协议适配器）。
pub fn responses_stream<S, E>(alias: &str, include_stream_usage: bool, source: S, terminal: Box<dyn FnMut(&str) + Send>) -> impl futures::Stream<Item = ProtoResult<axum::body::Bytes>>
where
    S: futures::Stream<Item = Result<axum::body::Bytes, E>> + Send + Unpin + 'static,
    E: Into<ProtocolError> + Send + 'static,
{
    let stream = futures::stream::unfold(Some((source, ResponsesStream::new(alias, include_stream_usage, terminal))), |state| async move {
        let (mut source, mut converter) = state?;
        loop {
            if let Some(error) = converter.take_error() {
                // 首帧已下发时给传输层一次冲刷窗口，再断连，避免误判为响应头失败。
                tokio::time::sleep(Duration::from_millis(20)).await;
                return Some((Err(error), None));
            }
            match futures::StreamExt::next(&mut source).await {
                Some(Ok(chunk)) => match converter.push(&chunk) {
                    Ok(frames) if frames.is_empty() => continue,
                    Ok(frames) => {
                        let text: String = frames.into_iter().collect();
                        return Some((Ok(axum::body::Bytes::from(text.into_bytes())), Some((source, converter))));
                    }
                    Err(error) => return Some((Err(error), None)),
                },
                Some(Err(error)) => return Some((Err(error.into()), None)),
                None => return converter.finish().err().map(|error| (Err(error), None)),
            }
        }
    });
    stream
}

#[cfg(test)]
mod tests {
    use super::*;

    fn json(value: &str) -> Value {
        serde_json::from_str(value).expect("fixture json")
    }

    /// 验证 chat 只改 model 且 responses 请求完整映射。
    #[test]
    fn chat_request_and_response_passthrough() {
        assert_eq!(upstream_path(ProviderProtocol::Chat), "/chat/completions");
        assert_eq!(upstream_path(ProviderProtocol::Responses), "/responses");
        let body = json(r#"{"model":"alias/x","messages":[{"role":"user","content":"hi"}],"temperature":0.5,"vendor":1}"#);
        let converted = convert_request(ProviderProtocol::Chat, body.as_object().unwrap(), "real/model");
        assert_eq!(converted["vendor"], 1);
        assert_eq!(converted["model"], "real/model");
        assert_eq!(convert_response(ProviderProtocol::Chat, &body, "alias/x").unwrap(), body);
    }

    /// 验证 Chat 流式用量选项完全由请求方控制，不注入默认字段。
    #[test]
    fn chat_stream_usage_option_is_transparent() {
        let no_options = json(r#"{"model":"alias/x","stream":true,"messages":[{"role":"user","content":"透传流式用量选项"}]}"#);
        let converted = convert_request(ProviderProtocol::Chat, no_options.as_object().unwrap(), "real/model");
        assert!(converted.get("stream_options").is_none());

        let body = no_options;
        for options in [
            json!({"include_usage":true}),
            json!({"include_usage":false,"other":1}),
            json!({"other":1}),
        ] {
            let mut body = body.clone();
            body["stream_options"] = options.clone();
            let converted = convert_request(ProviderProtocol::Chat, body.as_object().unwrap(), "real/model");
            assert_eq!(converted["stream_options"], options);
        }
    }

    /// 验证 Chat 到 Responses 的协议映射并丢弃不兼容的 Chat 用量选项。
    #[test]
    fn chat_to_responses_request() {
        let body = json(r#"{
            "model":"alias/x",
            "messages":[
                {"role":"system","content":"规则一"},
                {"role":"developer","content":"规则二"},
                {"role":"user","content":"查天气"},
                {"role":"assistant","content":"","tool_calls":[{"id":"call_1","type":"function","function":{"name":"weather","arguments":"{\"city\":\"北京\"}"}}]},
                {"role":"tool","tool_call_id":"call_1","content":"晴"}
            ],
            "tools":[{"type":"function","function":{"name":"weather","description":"天气","parameters":{"type":"object"}}}],
            "max_tokens":100,"temperature":0.3,"stream":true,"stream_options":{"include_usage":false,"other":1},"vendor_extra":"drop"
        }"#);
        let converted = convert_request(ProviderProtocol::Responses, body.as_object().unwrap(), "real/model");
        assert_eq!(converted["model"], "real/model");
        assert_eq!(converted["instructions"], "规则一\n规则二");
        assert_eq!(converted["tools"][0]["strict"], false);
        assert_eq!(converted["max_output_tokens"], 100);
        assert_eq!(converted["stream"], true);
        assert!(converted.get("stream_options").is_none());
        assert!(converted.get("vendor_extra").is_none());
        let input = converted["input"].as_array().unwrap();
        assert_eq!(input.len(), 3);
        assert_eq!(input[0], json(r#"{"role":"user","content":"查天气"}"#));
        assert_eq!(input[1]["type"], "function_call");
        assert_eq!(input[1]["call_id"], "call_1");
        assert_eq!(input[2]["type"], "function_call_output");
        assert_eq!(input[2]["output"], "晴");
    }

    /// 验证多模态、file 块、reasoning 与结构化输出映射。
    #[test]
    fn responses_request_multimodal_and_advanced_fields() {
        let body = json(r#"{
            "messages":[{"role":"user","content":[
                {"type":"text","text":"看图"},
                {"type":"image_url","image_url":{"url":"data:image/png;base64,AA==","detail":"high"}},
                {"type":"file","file":{"file_id":"file_1","filename":"a.txt"}}
            ]}],
            "reasoning":{"effort":"xhigh"},"thinking":{"type":"enabled"},"stream":true,
            "tool_choice":{"type":"function","function":{"name":"weather"}},
            "response_format":{"type":"json_schema","json_schema":{"name":"forecast","schema":{"type":"object"},"description":"说明"}},
            "metadata":{"trace":"t"},"parallel_tool_calls":false,"store":false,"max_completion_tokens":9
        }"#);
        let converted = convert_request(ProviderProtocol::Responses, body.as_object().unwrap(), "real/model");
        let content = &converted["input"][0]["content"];
        assert_eq!(content[0], json(r#"{"type":"input_text","text":"看图"}"#));
        assert_eq!(content[1]["detail"], "high");
        assert_eq!(content[2]["type"], "input_file");
        assert_eq!(content[2]["file_id"], "file_1");
        assert_eq!(converted["reasoning"]["effort"], "xhigh");
        assert_eq!(converted["tool_choice"], json(r#"{"type":"function","name":"weather"}"#));
        assert_eq!(converted["text"]["format"]["type"], "json_schema");
        assert_eq!(converted["text"]["format"]["description"], "说明");
        assert_eq!(converted["metadata"]["trace"], "t");
        assert_eq!(converted["parallel_tool_calls"], false);
        assert_eq!(converted["store"], false);
        assert_eq!(converted["max_output_tokens"], 9);
    }

    /// 验证纯字符串、无 effort 的 thinking 不产生 reasoning。
    #[test]
    fn responses_request_plain_content() {
        let body = json(r#"{"messages":[{"role":"user","content":"你好"}],"thinking":{"type":"disabled"}}"#);
        let converted = convert_request(ProviderProtocol::Responses, body.as_object().unwrap(), "real/model");
        assert_eq!(converted["input"][0]["content"], "你好");
        assert!(converted.get("reasoning").is_none());
    }

    /// 验证 Responses 非流式响应聚合、usage 改名与失败分类。
    #[test]
    fn responses_response_conversion() {
        let payload = json(r#"{
            "id":"resp_1","created_at":1700000000,"status":"completed",
            "output":[{"type":"message","content":[{"type":"output_text","text":"你好"},{"type":"output_text","text":"世界"}]},
                      {"type":"function_call","call_id":"call_9","name":"weather","arguments":"{}"}],
            "usage":{"input_tokens":12,"output_tokens":5,"total_tokens":17}
        }"#);
        let converted = convert_response(ProviderProtocol::Responses, &payload, "alias/x").unwrap();
        assert_eq!(converted["model"], "alias/x");
        assert_eq!(converted["id"], "resp_1");
        assert_eq!(converted["choices"][0]["finish_reason"], "tool_calls");
        assert_eq!(converted["choices"][0]["message"]["content"], "你好世界");
        assert_eq!(converted["usage"], json(r#"{"prompt_tokens":12,"completion_tokens":5,"total_tokens":17}"#));
        let without_usage = json(r#"{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"无用量字段"}]}]}"#);
        let without_usage = convert_response(ProviderProtocol::Responses, &without_usage, "alias/x").unwrap();
        assert!(without_usage.get("usage").is_none());
        let failed = json(r#"{"status":"failed","output":[],"error":{"message":"private"}}"#);
        assert_eq!(convert_response(ProviderProtocol::Responses, &failed, "alias/x").unwrap_err().code, "UPSTREAM_GENERATION_FAILED");
        let empty = json(r#"{"status":"completed","output":[]}"#);
        assert_eq!(convert_response(ProviderProtocol::Responses, &empty, "alias/x").unwrap_err().code, "UPSTREAM_EMPTY_OUTPUT");
    }

    /// 验证 Responses 缓存与思考用量映射到 CodeBuddy 消费的标准字段。
    #[test]
    fn responses_usage_preserves_codebuddy_details() {
        let payload = json(r#"{
            "id":"resp_usage","created_at":1700000000,"status":"completed",
            "output":[{"type":"message","content":[{"type":"output_text","text":"应请求流式用量并保留缓存明细。"}]}],
            "usage":{
                "input_tokens":1200,"output_tokens":300,"total_tokens":1500,
                "input_tokens_details":{"cached_tokens":1000,"cache_creation_input_tokens":50},
                "output_tokens_details":{"reasoning_tokens":120}
            }
        }"#);
        let converted = convert_response(ProviderProtocol::Responses, &payload, "alias/x").unwrap();
        assert_eq!(converted["usage"], json!({
            "prompt_tokens":1200,"completion_tokens":300,"total_tokens":1500,
            "prompt_tokens_details":{"cached_tokens":1000},"prompt_cache_hit_tokens":1000,
            "prompt_cache_write_tokens":50,"completion_tokens_details":{"reasoning_tokens":120},
            "completion_thinking_tokens":120
        }));
    }

    /// 验证 Responses 上游用量只在下游开启且可映射时转为 Chat 用量帧。
    #[test]
    fn responses_stream_respects_usage_opt_in_and_upstream_usage() {
        let with_usage = "data: {\"type\":\"response.output_text.delta\",\"delta\":\"实际用量\"}\n\n"
            .to_owned()
            + "data: {\"type\":\"response.completed\",\"response\":{\"usage\":{\"input_tokens\":80,\"output_tokens\":20,\"total_tokens\":100,\"input_tokens_details\":{\"cached_tokens\":60},\"output_tokens_details\":{\"reasoning_tokens\":8}}}}\n\n";
        let mut requested = ResponsesStream::new("alias/x", true, Box::new(|_| {}));
        let text = requested.push(with_usage.as_bytes()).unwrap().join("");
        let usage_frame = text.split("\n\n").find(|frame| frame.contains("\"choices\":[]")).expect("usage frame");
        let usage: Value = serde_json::from_str(usage_frame.strip_prefix("data: ").unwrap()).unwrap();
        assert_eq!(usage["usage"]["prompt_tokens"], 80);
        assert_eq!(usage["usage"]["prompt_tokens_details"]["cached_tokens"], 60);
        assert_eq!(usage["usage"]["completion_tokens_details"]["reasoning_tokens"], 8);
        assert!(text.find("\"choices\":[]").unwrap() < text.find("data: [DONE]").unwrap());

        let mut disabled = ResponsesStream::new("alias/x", false, Box::new(|_| {}));
        let disabled_text = disabled.push(with_usage.as_bytes()).unwrap().join("");
        assert!(!disabled_text.contains("\"choices\":[]"));

        let without_usage = "data: {\"type\":\"response.output_text.delta\",\"delta\":\"没有用量\"}\n\n"
            .to_owned()
            + "data: {\"type\":\"response.completed\"}\n\n";
        let mut no_upstream_usage = ResponsesStream::new("alias/x", true, Box::new(|_| {}));
        let no_usage_text = no_upstream_usage.push(without_usage.as_bytes()).unwrap().join("");
        assert!(!no_usage_text.contains("\"choices\":[]"));

        let unrecognized_usage = "data: {\"type\":\"response.output_text.delta\",\"delta\":\"无可映射用量\"}\n\n"
            .to_owned()
            + "data: {\"type\":\"response.completed\",\"response\":{\"usage\":{\"vendor_metric\":7}}}\n\n";
        let mut unmapped = ResponsesStream::new("alias/x", true, Box::new(|_| {}));
        let unmapped_text = unmapped.push(unrecognized_usage.as_bytes()).unwrap().join("");
        assert!(!unmapped_text.contains("\"choices\":[]"));
    }

    /// 验证 SSE 跨 chunk、事件名、终止帧与未完成失败。
    #[test]
    fn responses_stream_conversion() {
        let mut stream = ResponsesStream::new("alias/x", true, Box::new(|_| {}));
        let raw_text = "data: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_stream\",\"created_at\":1700000001}}\r\n\r\nevent: response.output_text.delta\r\ndata: {\r\ndata: \"delta\":\"文\"}\r\n\r\ndata: {\"type\":\"response.completed\"}\r\n\r\n";
        let raw = raw_text.as_bytes();
        let split = 9;
        let mut text = stream.push(&raw[..split]).unwrap().join("");
        text.push_str(&stream.push(&raw[split..]).unwrap().join(""));
        assert!(text.contains("\"content\":\"文\""));
        assert!(text.ends_with("data: [DONE]\n\n"));
        assert!(text.contains("\"id\":\"resp_stream\""));
        let incomplete = ResponsesStream::new("alias/x", false, Box::new(|_| {}));
        assert_eq!(incomplete.finish().unwrap_err().code, "UPSTREAM_STREAM_INCOMPLETE");
    }
}
