//! 模型发现与能力归一化（上游 /models + Ollama /api/show）。
//! 只访问用户保存的基础地址，不试探路径、不跟随重定向、不回显上游错误正文。
use super::errors::{AppError, AppResult};
use super::models::{Capabilities, CapabilitySource, DiscoveredModel, Provider};
use reqwest::header::{HeaderMap, HeaderValue, AUTHORIZATION, CONTENT_TYPE, USER_AGENT};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::time::Duration;

const MODALITIES: &[&str] = &["text", "image", "audio", "video", "file", "pdf"];
const EFFORTS: &[&str] = &["low", "medium", "high", "xhigh", "max"];

/// 发现上游模型（模型发现）。
pub async fn discover(provider: &Provider, credentials: &super::models::CredentialBundle, user_agent: &str) -> AppResult<Vec<DiscoveredModel>> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| AppError::DiscoveryFailed)?;
    let url = format!("{}/models", provider.endpoint.trim_end_matches('/'));
    let response = client.get(url).headers(headers(credentials, user_agent, false)).send().await
        .map_err(|_| AppError::DiscoveryFailed)?;
    let status = response.status().as_u16();
    if !response.status().is_success() {
        return Err(match status {
            301 | 302 | 303 | 307 | 308 => AppError::DiscoveryRedirect,
            401 | 403 => AppError::DiscoveryAuthFailed,
            404 | 405 => AppError::DiscoveryListUnavailable,
            _ => AppError::DiscoveryFailed,
        });
    }
    let value: Value = response.json().await.map_err(|_| AppError::InvalidModelList)?;
    let rows = value.get("data").and_then(Value::as_array).ok_or(AppError::InvalidModelList)?;
    let mut grouped: Vec<(String, Value)> = Vec::new();
    for row in rows {
        let id = row.get("id").and_then(Value::as_str).ok_or(AppError::InvalidModelList)?;
        if id.is_empty() || id.encode_utf16().count() > 512 || id.chars().any(|c| matches!(c, '\r' | '\n' | '\0')) {
            return Err(AppError::InvalidModelList);
        }
        let fields = read_upstream_fields(row);
        if let Some(entry) = grouped.iter_mut().find(|(existing, _)| existing == id) {
            merge_fields(&mut entry.1, &fields);
        } else {
            grouped.push((id.into(), fields));
        }
    }
    if let Some(base) = ollama_native_base(&provider.endpoint) {
        for (id, capabilities) in grouped.iter_mut() {
            let detail_headers = headers(credentials, user_agent, true);
            let detail = client.post(format!("{base}/api/show"))
                .headers(detail_headers)
                .json(&json!({ "model": id }))
                .send().await;
            let Ok(detail) = detail else { continue; };
            if !detail.status().is_success() { continue; }
            if let Ok(value) = detail.json::<Value>().await {
                merge_fields(capabilities, &read_ollama_show_fields(&value));
            }
        }
    }
    Ok(grouped.into_iter().map(|(id, upstream)| merge_discovered(&id, upstream)).collect())
}

fn headers(credentials: &super::models::CredentialBundle, user_agent: &str, json: bool) -> HeaderMap {
    let mut map = HeaderMap::new();
    for (name, value) in &credentials.headers {
        if let (Ok(name), Ok(value)) = (reqwest::header::HeaderName::from_bytes(name.as_bytes()), HeaderValue::from_str(value)) {
            map.insert(name, value);
        }
    }
    if let Ok(value) = HeaderValue::from_str(user_agent) { map.insert(USER_AGENT, value); }
    if json { map.insert(CONTENT_TYPE, HeaderValue::from_static("application/json")); }
    if !credentials.api_key.is_empty() {
        if let Ok(value) = HeaderValue::from_str(&format!("Bearer {}", credentials.api_key)) { map.insert(AUTHORIZATION, value); }
    }
    map
}

fn ollama_native_base(endpoint: &str) -> Option<String> {
    let parsed = reqwest::Url::parse(endpoint).ok()?;
    if parsed.host_str() == Some("localhost") || parsed.host_str() == Some("127.0.0.1") {
        if parsed.port() == Some(11434) { return Some("http://127.0.0.1:11434".into()); }
    }
    None
}

fn merge_discovered(id: &str, upstream: Value) -> DiscoveredModel {
    let mut capabilities = Capabilities::default();
    let mut sources = BTreeMap::new();
    for (fields, source) in [
        (catalog_capabilities(id), CapabilitySource::Catalog),
        (upstream, CapabilitySource::Upstream),
    ] {
        if let Some(object) = fields.as_object() {
            for (key, value) in object {
                if value.is_null() { continue; }
                merge_value(&mut capabilities, key, value.clone());
                sources.insert(key.clone(), source.clone());
            }
        }
    }
    if sources.is_empty() {
        return DiscoveredModel { id: id.into(), capabilities: None, capability_sources: None };
    }
    DiscoveredModel { id: id.into(), capabilities: Some(capabilities), capability_sources: Some(sources) }
}

fn catalog_capabilities(id: &str) -> Value {
    if id == "gpt-4o" || id == "gpt-4o-mini" {
        json!({"inputModalities":["text","image"],"outputModalities":["text"]})
    } else {
        json!({})
    }
}

fn read_upstream_fields(row: &Value) -> Value {
    let mut fields = Map::new();
    let top = row.as_object();
    let nested = row.get("capabilities").and_then(Value::as_object);
    let architecture = row.get("architecture").and_then(Value::as_object);
    let modalities_block = row.get("modalities").and_then(Value::as_object);
    let limit = row.get("limit").and_then(Value::as_object);
    let context = limit.and_then(|value| value.get("context")).and_then(positive);
    let output = limit.and_then(|value| value.get("output")).and_then(positive);
    let top_provider_output = row.get("top_provider").and_then(|value| value.get("max_completion_tokens")).and_then(positive);
    let input_modalities = modalities_block.and_then(|value| value.get("input")).and_then(modalities);
    let output_modalities = modalities_block.and_then(|value| value.get("output")).and_then(modalities);
    let has_limit = context.is_some() || output.is_some();
    let has_modalities = input_modalities.is_some() || output_modalities.is_some();
    let structured = (has_limit && has_modalities)
        || (input_modalities.is_some() && output_modalities.is_some())
        || (top.and_then(|value| value.get("tool_call")).and_then(Value::as_bool).is_some() && (has_limit || has_modalities));
    let architecture_input = architecture.and_then(|value| value.get("input_modalities")).and_then(modalities);
    let architecture_output = architecture.and_then(|value| value.get("output_modalities")).and_then(modalities);
    let architecture_modalities = architecture_input.is_some() || architecture_output.is_some();
    let architecture_evidence = architecture_modalities || top.and_then(|value| value.get("tool_call")).and_then(Value::as_bool).is_some();
    let structured_evidence = structured || architecture_evidence;

    // 上限候选顺序：capabilities 同名 > 顶层同名 > 被识别的结构化 limit > 明确别名 > top_provider 推荐值。
    for (key, canonical, aliases, structured_value, recommendation) in [
        ("contextWindow", "contextWindow", &["context_window", "context_length"][..], context, None),
        (
            "maxOutputTokens",
            "maxOutputTokens",
            &["max_output_tokens"][..],
            output,
            top_provider_output,
        ),
    ] {
        let nested_value = nested.and_then(|map| map.get(canonical)).and_then(positive);
        let top_value = top.and_then(|map| map.get(canonical)).and_then(positive);
        let structured_value = structured_evidence.then_some(structured_value).flatten();
        let alias_value = aliases.iter().flat_map(|name| {
            [nested.and_then(|map| map.get(*name)), top.and_then(|map| map.get(*name))]
        }).flatten().find_map(positive);
        let selected = nested_value.or(top_value).or(structured_value).or(alias_value).or(recommendation);
        set(&mut fields, key, selected.map(|value| json!(value)));
    }
    let architecture_input = architecture.and_then(|value| value.get("input_modalities")).and_then(modalities);
    let architecture_output = architecture.and_then(|value| value.get("output_modalities")).and_then(modalities);
    set(&mut fields, "inputModalities", architecture_input.or_else(|| if structured { input_modalities } else { None }).map(|value| json!(value)));
    set(&mut fields, "outputModalities", architecture_output.or_else(|| if structured { output_modalities } else { None }).map(|value| json!(value)));
    let parameters = row.get("supported_parameters").and_then(Value::as_array);
    if parameters.is_some_and(|items| items.iter().all(Value::is_string) && items.iter().any(|item| item.as_str() == Some("tools"))) {
        set(&mut fields, "tools", Some(json!(true)));
    }
    for (key, aliases) in [
        ("inputModalities", &["input_modalities"][..]),
        ("outputModalities", &["output_modalities"][..]),
        ("tools", &["supports_tool_call", "supports_tools", "tool_call"][..]),
        ("reasoning", &["supports_reasoning"][..]),
        ("reasoningEfforts", &["reasoning_efforts"][..]),
        ("canDisableReasoning", &["can_disable_reasoning"][..]),
    ] {
        if let Some(value) = alias_value(top, nested, aliases) {
            let structured_only = key == "inputModalities" || key == "outputModalities";
            if !structured || !structured_only {
                set(&mut fields, key, normalized(key, value));
            }
        }
    }
    Value::Object(fields)
}

fn read_ollama_show_fields(value: &Value) -> Value {
    let mut fields = Map::new();
    let declared: Vec<String> = value.get("capabilities").and_then(Value::as_array)
        .map(|items| items.iter().filter_map(Value::as_str).map(|item| item.trim().to_ascii_lowercase()).collect())
        .unwrap_or_default();
    if declared.is_empty() { return Value::Object(fields); }
    let context = value.get("model_info").and_then(Value::as_object).and_then(|info| {
        info.iter().filter(|(key, _)| key.ends_with(".context_length"))
            .find_map(|(_, limit)| positive(limit).or_else(|| limit.as_str()?.parse::<i64>().ok().filter(|limit| *limit > 0)))
    });
    set(&mut fields, "contextWindow", context.map(|limit| json!(limit)));
    let has = |name: &str| declared.iter().any(|item| item == name);
    set(&mut fields, "inputModalities", Some(if has("vision") { json!(["text","image"]) } else { json!(["text"]) }));
    set(&mut fields, "tools", Some(json!(has("tools"))));
    set(&mut fields, "reasoning", Some(json!(has("thinking"))));
    if has("thinking") {
        if let Some(values) = value.pointer("/thinking/values").and_then(Value::as_array) {
            let mut supported = Vec::new();
            for effort in values.iter().filter_map(Value::as_str).filter(|effort| EFFORTS.contains(effort)) {
                if !supported.contains(&effort) { supported.push(effort); }
            }
            if !supported.is_empty() { set(&mut fields, "reasoningEfforts", Some(json!(supported))); }
            let has_true = values.contains(&Value::Bool(true));
            let has_false = values.contains(&Value::Bool(false));
            if has_true || has_false {
                set(&mut fields, "canDisableReasoning", Some(json!(has_true && has_false)));
                if has_false && !has_true { set(&mut fields, "reasoning", Some(json!(false))); }
            }
        }
    }
    Value::Object(fields)
}

fn alias_value<'a>(top: Option<&'a serde_json::Map<String, Value>>, nested: Option<&'a serde_json::Map<String, Value>>, aliases: &[&str]) -> Option<&'a Value> {
    for key in aliases {
        if let Some(value) = top.and_then(|map| map.get(*key)).or_else(|| nested.and_then(|map| map.get(*key))) {
            if !value.is_null() { return Some(value); }
        }
    }
    None
}

fn normalized(key: &str, value: &Value) -> Option<Value> {
    match key {
        "inputModalities" | "outputModalities" => modalities(value).map(|list| json!(list)),
        "reasoningEfforts" => efforts(value).map(|list| json!(list)),
        "tools" | "reasoning" | "canDisableReasoning" => value.as_bool().map(|flag| json!(flag)),
        _ => None,
    }
}

fn set(fields: &mut Map<String, Value>, key: &str, value: Option<Value>) {
    if let Some(value) = value { fields.insert(key.into(), value); }
}

fn merge_fields(target: &mut Value, source: &Value) {
    if let (Some(target), Some(source)) = (target.as_object_mut(), source.as_object()) {
        for (key, value) in source {
            if !value.is_null() { target.insert(key.clone(), value.clone()); }
        }
    }
}

fn merge_value(capabilities: &mut Capabilities, key: &str, value: Value) {
    match key {
        "contextWindow" => capabilities.context_window = value.as_i64(),
        "maxOutputTokens" => capabilities.max_output_tokens = value.as_i64(),
        "inputModalities" => { if let Some(list) = string_list(&value) { capabilities.input_modalities = list; } }
        "outputModalities" => { if let Some(list) = string_list(&value) { capabilities.output_modalities = list; } }
        "tools" => { if let Some(flag) = value.as_bool() { capabilities.tools = flag; } }
        "reasoning" => { if let Some(flag) = value.as_bool() { capabilities.reasoning = flag; } }
        "reasoningEfforts" => { if let Some(list) = string_list(&value) { capabilities.reasoning_efforts = list; } }
        "canDisableReasoning" => { if let Some(flag) = value.as_bool() { capabilities.can_disable_reasoning = flag; } }
        _ => {}
    }
}

fn positive(value: &Value) -> Option<i64> {
    value.as_i64().filter(|number| *number > 0)
}

fn modalities(value: &Value) -> Option<Vec<String>> {
    let list = string_list(value)?;
    if list.iter().all(|item| MODALITIES.contains(&item.as_str())) { Some(list) } else { None }
}

fn efforts(value: &Value) -> Option<Vec<String>> {
    let list = string_list(value)?;
    if list.iter().all(|item| EFFORTS.contains(&item.as_str())) { Some(list) } else { None }
}

fn string_list(value: &Value) -> Option<Vec<String>> {
    let items = value.as_array()?;
    if !items.iter().all(Value::is_string) { return None; }
    let mut result = Vec::new();
    for item in items {
        let text = item.as_str()?.trim().to_owned();
        if !result.contains(&text) { result.push(text); }
    }
    Some(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::models::{CredentialBundle, ProviderProtocol};
    use axum::{routing::get, Router};
    use parking_lot::Mutex;
    use std::sync::Arc;
    use tokio::net::TcpListener;

    #[derive(Clone, Default)]
    struct Capture { authorization: Arc<Mutex<String>> }

    async fn spawn(router: Router) -> (u16, tokio::task::JoinHandle<()>) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = tokio::spawn(async move { let _ = axum::serve(listener, router).await; });
        (port, handle)
    }

    fn provider(endpoint: &str) -> Provider {
        Provider {
            id: "p".into(), code: "mock".into(), name: "Mock".into(), endpoint: endpoint.into(),
            protocol: ProviderProtocol::Chat, enabled: true, credential_ref: None,
            header_names: vec![], has_credentials: true, ua_allowlist: None,
        }
    }

    /// 发现能力白名单与目录补缺。
    #[tokio::test]
    async fn discovery_merges_capabilities() {
        let capture = Capture::default();
        let app = Router::new().route("/v1/models", get({
            let capture = capture.clone();
            move |headers: axum::http::HeaderMap| {
                let capture = capture.clone();
                async move {
                    *capture.authorization.lock() = headers.get("authorization").and_then(|value| value.to_str().ok()).unwrap_or("").into();
                    axum::Json(json!({ "data": [
                        { "id": "gpt-4o", "context_window": 128000, "supports_tools": true },
                        { "id": "custom", "capabilities": { "max_output_tokens": 4096 } }
                    ] }))
                }
            }
        }));
        let (port, task) = spawn(app).await;
        let credentials = CredentialBundle { api_key: "fixture-key".into(), headers: Default::default() };
        let models = discover(&provider(&format!("http://127.0.0.1:{port}/v1")), &credentials, "BuddyMux/0.2.0").await.unwrap();
        assert_eq!(models.len(), 2);
        assert_eq!(models[0].id, "gpt-4o");
        assert_eq!(models[0].capabilities.as_ref().unwrap().context_window, Some(128000));
        assert!(models[0].capabilities.as_ref().unwrap().tools);
        assert_eq!(models[0].capability_sources.as_ref().unwrap()["contextWindow"], CapabilitySource::Upstream);
        assert_eq!(models[0].capability_sources.as_ref().unwrap()["inputModalities"], CapabilitySource::Catalog);
        assert_eq!(*capture.authorization.lock(), "Bearer fixture-key");
        task.abort();
    }

    /// 自定义模型上限候选按来源优先级选择，推荐值不能覆盖显式声明。
    #[test]
    fn token_limit_candidates_follow_source_priority() {
        let complete = read_upstream_fields(&json!({
            "id":"custom-chat",
            "capabilities":{"contextWindow":262144,"maxOutputTokens":2048,"context_window":524288},
            "contextWindow":196608,"maxOutputTokens":4096,"context_window":786432,"max_output_tokens":8192,
            "limit":{"context":131072,"output":16384},
            "modalities":{"input":["text"],"output":["text"]},
            "top_provider":{"max_completion_tokens":32768}
        }));
        assert_eq!(complete["contextWindow"], 262144);
        assert_eq!(complete["maxOutputTokens"], 2048);

        let explicit_alias_beats_recommendation = read_upstream_fields(&json!({
            "id":"custom-chat","max_output_tokens":4096,"top_provider":{"max_completion_tokens":32768}
        }));
        assert_eq!(explicit_alias_beats_recommendation["maxOutputTokens"], 4096);

        let recognized_limit_beats_alias = read_upstream_fields(&json!({
            "id":"custom-chat","context_window":960000,
            "limit":{"context":131072},"modalities":{"input":["text"],"output":["text"]}
        }));
        assert_eq!(recognized_limit_beats_alias["contextWindow"], 131072);

        let unrecognized_limit_does_not_shadow_alias = read_upstream_fields(&json!({
            "id":"custom-chat","context_window":960000,"limit":{"context":131072}
        }));
        assert_eq!(unrecognized_limit_does_not_shadow_alias["contextWindow"], 960000);

        let invalid_structured_uses_valid_alias = read_upstream_fields(&json!({
            "id":"custom-chat","context_window":960000,"limit":{"context":-1},"modalities":{"input":["text"],"output":["text"]}
        }));
        assert_eq!(invalid_structured_uses_valid_alias["contextWindow"], 960000);

        let recommendation_is_last_resort = read_upstream_fields(&json!({
            "id":"custom-chat","top_provider":{"max_completion_tokens":32768}
        }));
        assert_eq!(recommendation_is_last_resort["maxOutputTokens"], 32768);
    }

    /// 默认能力不成为目录证据，上游声明可覆盖目录。
    #[test]
    fn capability_sources_only_include_declared_fields() {
        let unknown = merge_discovered("custom", json!({}));
        assert!(unknown.capabilities.is_none());
        assert!(unknown.capability_sources.is_none());
        let custom = merge_discovered("custom", json!({"tools":false}));
        assert_eq!(custom.capability_sources.unwrap(), BTreeMap::from([("tools".into(), CapabilitySource::Upstream)]));
        let known = merge_discovered("gpt-4o", json!({"inputModalities":["text"]}));
        assert_eq!(known.capabilities.unwrap().input_modalities, vec!["text"]);
        assert_eq!(known.capability_sources.unwrap(), BTreeMap::from([
            ("inputModalities".into(), CapabilitySource::Upstream),
            ("outputModalities".into(), CapabilitySource::Catalog),
        ]));
    }

    /// Ollama 只使用声明能力，不从模型名推断或伪造思考强度。
    #[test]
    fn ollama_reads_context_vision_and_thinking() {
        let fields = read_ollama_show_fields(&json!({
            "model_info":{"general.architecture":"fixture","fixture.context_length":32768},
            "capabilities":["completion","tools","vision","thinking"],
            "thinking":{"values":[true,false,"low","high","high","unknown"]}
        }));
        assert_eq!(fields, json!({"contextWindow":32768,"inputModalities":["text","image"],
            "tools":true,"reasoning":true,"reasoningEfforts":["low","high"],"canDisableReasoning":true}));
        assert_eq!(read_ollama_show_fields(&json!({"capabilities":["thinking"]})),
            json!({"inputModalities":["text"],"tools":false,"reasoning":true}));
        let disabled = read_ollama_show_fields(&json!({"capabilities":["thinking"],"thinking":{"values":[false]}}));
        assert_eq!(disabled["reasoning"], false);
        assert_eq!(disabled["canDisableReasoning"], false);
        assert_eq!(read_ollama_show_fields(&json!({"model_info":{"fixture.context_length":32768}})), json!({}));
    }

    /// 重定向不被跟随，错误码稳定。
    #[tokio::test]
    async fn discovery_rejects_redirect() {
        let app = Router::new().route("/v1/models", get(|| async {
            (axum::http::StatusCode::FOUND, [(axum::http::header::LOCATION, "/elsewhere")])
        }));
        let (port, task) = spawn(app).await;
        let credentials = CredentialBundle { api_key: String::new(), headers: Default::default() };
        let error = discover(&provider(&format!("http://127.0.0.1:{port}/v1")), &credentials, "BuddyMux/0.2.0").await.unwrap_err();
        assert_eq!(error.code(), "DISCOVERY_REDIRECT");
        task.abort();
    }
}
