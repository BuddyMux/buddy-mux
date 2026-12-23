//! 工具目标管理（WorkBuddy / CodeBuddy CN 配置投影）。
//! 对齐旧 TypeScript：owner 增量合并、预览批准令牌、原文备份与 0600 原子替换。
use super::errors::{AppError, AppResult};
use super::models::{
    CapabilitySource, ClientTarget, Definitions, PublicTarget, TargetModel, TargetReceipt, TargetSelection,
};
use super::repository::Repository;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::fs;
use crate::platform_fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use uuid::Uuid;

const MANAGED_FIELDS: &[&str] = &[
    "id", "name", "vendor", "url", "apiKey", "api", "buddyMuxOwner", "maxInputTokens", "maxOutputTokens",
    "supportsToolCall", "supportsImages", "supportsReasoning", "reasoning", "thinkingLevelMap", "buddyMuxCapabilities",
    "contextWindow", "inputModalities", "outputModalities", "tools", "reasoningEfforts", "canDisableReasoning",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TargetInput {
    name: String,
    tool: String,
    path: String,
    selection: TargetSelection,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TargetUpdate {
    name: Option<String>,
    selection: Option<TargetSelection>,
    expected_revision: Option<u64>,
}

#[derive(Debug, Clone)]
struct Approval {
    target_id: String,
    revision: u64,
    path: String,
    canonical_path: String,
    projection_hash: String,
    baseline_hash: Option<String>,
    clear: bool,
    expires: u64,
    empty: bool,
    removed: Vec<String>,
    /// 待恢复归属标记的模型，确认前不写文件。
    repaired: Vec<String>,
}

/// 历史归属证据：仅使用本目标回执和当前实例网关信息。
struct OwnershipHistory<'a> {
    models: &'a [TargetModel],
    url: String,
    token: &'a str,
}

#[derive(Debug, Clone)]
struct ConfigPreview {
    baseline_hash: Option<String>,
    exists: bool,
    added: Vec<String>,
    removed: Vec<String>,
    updated: Vec<String>,
    unchanged: Vec<String>,
    /// 经历史证据核验、等待确认恢复的模型。
    repaired: Vec<String>,
    changed: bool,
}

/// 工具目标管理器（客户端接入管理器）
pub struct TargetManager {
    repo: Arc<Mutex<Repository>>,
    token: String,
    mode: String,
    legacy_path: String,
    port: u16,
    approvals: Mutex<Vec<(String, Approval)>>,
    errors: Mutex<HashMap<String, String>>,
}

impl TargetManager {
    /// 创建目标管理器（构造目标管理器）。
    pub fn new(repo: Arc<Mutex<Repository>>, token: String, mode: String, legacy_path: String, port: u16) -> Self {
        Self {
            repo, token, mode, legacy_path, port,
            approvals: Mutex::new(Vec::new()),
            errors: Mutex::new(HashMap::new()),
        }
    }

    /// 工具预设（可用客户端预设）。
    pub fn presets(&self) -> Vec<Value> {
        let workbuddy = Path::new(&self.legacy_path); // 启动时已经解析的配置文件
        if !workbuddy.is_absolute() { return Vec::new(); }
        let codebuddy = if self.mode == "demo" { // 演示预设不得引用真实用户目录
            workbuddy.parent().map(|dir| dir.join("codebuddy-models.json"))
        } else {
            platform_fs::codebuddy_config_dir().ok().map(|dir| dir.join("models.json"))
        };
        let mut presets = vec![ // 可用的工具预设
            json!({ "tool": "workbuddy", "name": "WorkBuddy", "path": self.legacy_path, "compatibility": "若客户端设置页显示其他路径，请按显示路径修改" }),
        ];
        if let Some(path) = codebuddy {
            presets.push(json!({ "tool": "codebuddy-cn", "name": "CodeBuddy 国内版", "path": path.to_string_lossy(), "compatibility": "本机 CodeBuddy 国内版已验证；不代表仅支持此版本" }));
        }
        presets
    }

    /// 公开目标状态（目标状态集合）。
    pub fn public_state(&self) -> AppResult<Vec<PublicTarget>> {
        let definitions = self.repo.lock().definitions()?;
        let mut result = Vec::new();
        for target in self.repo.lock().targets()? {
            let models = self.models(&target, &definitions);
            let entries = self.entries(&target, &definitions);
            let needs_update = target.receipt.as_ref()
                .map(|receipt| receipt.projection_hash != digest_json(&entries))
                .unwrap_or(true);
            let last_error = self.errors.lock().get(&target.id).cloned();
            result.push(PublicTarget {
                id: target.id, name: target.name, tool: target.tool, path: target.path, owner: target.owner,
                revision: target.revision, selection: target.selection, receipt: target.receipt,
                legacy_synced_version: target.legacy_synced_version, desired_models: models, needs_update,
                last_error, client_refresh: "unverified".into(),
            });
        }
        Ok(result)
    }

    /// 探测工具路径（目标探测）。
    pub fn detect(&self, input: &Value) -> AppResult<Value> {
        let tool = input.get("tool").and_then(Value::as_str).ok_or(AppError::InvalidInput)?;
        let preset = self.presets().into_iter().find(|item| item.get("tool").and_then(Value::as_str) == Some(tool)).ok_or(AppError::InvalidInput)?;
        let path = preset.get("path").and_then(Value::as_str).ok_or(AppError::InvalidInput)?;
        let (exists, format) = match canonical_path(path) {
            Ok(canonical) => match inspect_target_config(&canonical, &[], "__buddymux_readonly_probe__", None) {
                Ok(preview) => (preview.exists, if preview.exists { "valid" } else { "missing" }),
                Err(AppError::InvalidConfig) => (false, "invalid"),
                Err(AppError::ConfigPermissionDenied) => (false, "denied"),
                Err(_) => (false, "invalid"),
            },
            Err(AppError::ConfigPermissionDenied) => (false, "denied"),
            Err(_) => (false, "invalid"),
        };
        Ok(json!({ "candidates": [{ "path": path, "exists": exists, "format": format }] }))
    }

    /// 创建工具目标（目标创建）。
    pub fn create(&self, input: &Value) -> AppResult<()> {
        let data: TargetInput = serde_json::from_value(input.clone()).map_err(|_| AppError::InvalidInput)?;
        validate_text(&data.name)?;
        validate_tool(&data.tool)?;
        self.validate_selection(&data.selection)?;
        let canonical = self.checked_path(&data.path, None)?;
        let target = ClientTarget {
            id: Uuid::new_v4().to_string(),
            name: data.name.trim().into(),
            tool: data.tool,
            path: canonical,
            owner: self.repo.lock().installation_id.clone(),
            revision: 1,
            selection: data.selection,
            receipt: None,
            legacy_synced_version: None,
        };
        self.repo.lock().save_target(&target)
    }

    /// 更新工具目标（目标更新）。
    pub fn update(&self, id: &str, input: &Value) -> AppResult<()> {
        let data: TargetUpdate = serde_json::from_value(input.clone()).map_err(|_| AppError::InvalidInput)?;
        let mut target = self.target(id)?;
        if let Some(expected) = data.expected_revision {
            if expected != target.revision { return Err(AppError::TargetChanged); }
        }
        if let Some(name) = data.name { validate_text(&name)?; target.name = name.trim().into(); }
        if let Some(selection) = data.selection { self.validate_selection(&selection)?; target.selection = selection; }
        target.revision += 1;
        self.repo.lock().save_target(&target)
    }

    /// 删除工具目标（目标删除）。
    pub fn remove(&self, id: &str) -> AppResult<()> {
        self.target(id)?;
        self.repo.lock().delete_target(id)?;
        self.errors.lock().remove(id);
        Ok(())
    }

    /// 预览配置写入（写入预览）。
    pub fn preview(&self, id: &str, input: &Value) -> AppResult<Value> {
        let clear = input.get("clear").and_then(Value::as_bool) == Some(true);
        let target = self.target(id)?;
        let canonical = self.checked_path(&target.path, Some(id))?;
        let entries = if clear { Vec::new() } else { self.entries(&target, &self.repo.lock().definitions()?) };
        let history = self.ownership_history(&target); // 本目标历史归属证据
        let preview = inspect_target_config(&canonical, &entries, &target.owner, history.as_ref())?;
        if clear && target.receipt.is_none() && preview.removed.is_empty() { return Err(AppError::NoManagedEntries); }
        let now = now_millis();
        let mut approvals = self.approvals.lock();
        approvals.retain(|(_, item)| item.expires >= now);
        if approvals.len() >= 64 { approvals.remove(0); }
        let approval_id = Uuid::new_v4().to_string();
        approvals.push((approval_id.clone(), Approval {
            target_id: id.into(), revision: target.revision, path: target.path.clone(), canonical_path: canonical,
            projection_hash: digest_json(&entries), baseline_hash: preview.baseline_hash, clear,
            expires: now + 300_000, empty: entries.is_empty(), removed: preview.removed.clone(),
            repaired: preview.repaired.clone(),
        }));
        self.errors.lock().remove(id);
        Ok(json!({
            "approvalId": approval_id, "targetId": id, "path": target.path,
            "added": preview.added, "removed": preview.removed, "updated": preview.updated,
            "unchanged": preview.unchanged, "changed": preview.changed, "exists": preview.exists,
            "empty": entries.is_empty(), "clear": clear, "repaired": preview.repaired,
        }))
    }

    /// 确认配置写入（写入确认）。
    pub fn commit(&self, id: &str, input: &Value) -> AppResult<()> {
        let result = self.commit_inner(id, input);
        if let Err(error) = &result {
            self.errors.lock().insert(id.into(), error.to_string());
            let _ = self.repo.lock().set_meta("workbuddy_last_error", &error.to_string());
        } else {
            self.errors.lock().remove(id);
            let _ = self.repo.lock().set_meta("workbuddy_last_error", "");
        }
        result
    }

    fn commit_inner(&self, id: &str, input: &Value) -> AppResult<()> {
        let key = input.get("approvalId").and_then(Value::as_str).unwrap_or("");
        let approval = self.approvals.lock().iter().find(|(id, _)| id == key).map(|(_, item)| item.clone());
        self.approvals.lock().retain(|(approval_id, _)| approval_id != key);
        let approval = approval.ok_or(AppError::PreviewExpired)?;
        let target = self.target(id)?;
        if approval.target_id != id || approval.revision != target.revision || approval.path != target.path || approval.expires < now_millis() {
            return Err(AppError::PreviewExpired);
        }
        let canonical = self.checked_path(&target.path, Some(id))?;
        let definitions = self.repo.lock().definitions()?;
        let entries = if approval.clear { Vec::new() } else { self.entries(&target, &definitions) };
        if canonical != approval.canonical_path || digest_json(&entries) != approval.projection_hash { return Err(AppError::PreviewExpired); }
        if approval.empty && !approval.removed.is_empty() && input.get("confirmEmpty").and_then(Value::as_bool) != Some(true) {
            return Err(AppError::EmptyConfirmationRequired);
        }
        if self.checked_path(&target.path, Some(id))? != approval.canonical_path { return Err(AppError::PreviewExpired); }
        if !approval.repaired.is_empty() && input.get("confirmRepair").and_then(Value::as_bool) != Some(true) {
            return Err(AppError::OwnershipRepairConfirmationRequired);
        }
        let history = self.ownership_history(&target); // 本目标历史归属证据
        let written = commit_target_config(&canonical, &entries, &target.owner, approval.baseline_hash.as_deref(), history.as_ref())?;
        let mut next = target;
        if approval.clear {
            self.repo.lock().delete_target(id)?;
        } else {
            next.receipt = Some(TargetReceipt {
                projection_hash: digest_json(&entries),
                models: self.models(&next, &definitions),
                written_at: now_iso(),
                backup_path: written.backup_path,
            });
            self.repo.lock().save_target(&next)?;
        }
        Ok(())
    }

    /// 构建历史归属证据，不凭模型 ID 单独接管条目。
    fn ownership_history<'a>(&'a self, target: &'a ClientTarget) -> Option<OwnershipHistory<'a>> {
        target.receipt.as_ref().map(|receipt| OwnershipHistory {
            models: &receipt.models,
            url: format!("http://127.0.0.1:{}/v1/chat/completions", self.port),
            token: &self.token,
        })
    }

    fn target(&self, id: &str) -> AppResult<ClientTarget> {
        self.repo.lock().targets()?.into_iter().find(|target| target.id == id).ok_or(AppError::NotFound)
    }

    fn validate_selection(&self, selection: &TargetSelection) -> AppResult<()> {
        if selection.mode != "all" && selection.mode != "selected" { return Err(AppError::InvalidInput); }
        let known = self.repo.lock().definitions()?.routes.into_iter().map(|route| route.id).collect::<std::collections::HashSet<_>>();
        if selection.route_ids.iter().any(|id| !known.contains(id)) { return Err(AppError::InvalidSelection); }
        Ok(())
    }

    fn checked_path(&self, input: &str, except_id: Option<&str>) -> AppResult<String> {
        let canonical = canonical_path(input)?;
        if self.mode == "demo" {
            let root = canonical_path(&self.legacy_path).map(|path| PathBuf::from(path).parent().map(Path::to_path_buf).unwrap_or_default()).unwrap_or_default();
            if !Path::new(&canonical).starts_with(root) { return Err(AppError::DemoPathOverride); }
        }
        for other in self.repo.lock().targets()? {
            if Some(other.id.as_str()) == except_id { continue; }
            let other_canonical = canonical_path(&other.path).unwrap_or_else(|_| other.path);
            if path_identity(&other_canonical) == path_identity(&canonical) { return Err(AppError::TargetPathConflict); }
        }
        Ok(canonical)
    }

    fn entries(&self, target: &ClientTarget, definitions: &Definitions) -> Vec<Value> {
        let routes = if target.selection.mode == "all" {
            definitions.routes.clone()
        } else {
            definitions.routes.iter().filter(|route| target.selection.route_ids.contains(&route.id)).cloned().collect()
        };
        let snapshot = Definitions { providers: definitions.providers.clone(), routes };
        create_entries(&snapshot, &self.token, &target.owner, &format!("http://127.0.0.1:{}", self.port), &target.tool)
    }

    fn models(&self, target: &ClientTarget, definitions: &Definitions) -> Vec<TargetModel> {
        let ids = self.entries(target, definitions).into_iter()
            .filter_map(|entry| entry.get("id").and_then(Value::as_str).map(str::to_owned))
            .collect::<std::collections::HashSet<_>>();
        definitions.routes.iter().filter(|route| ids.contains(&route.alias))
            .map(|route| TargetModel { id: route.alias.clone(), provider_id: route.provider_id.clone() })
            .collect()
    }
}

/// 生成工具配置条目（工具投影）。
fn create_entries(definitions: &Definitions, token: &str, owner: &str, gateway_base: &str, tool: &str) -> Vec<Value> {
    let base = gateway_base.trim_end_matches('/');
    let mut entries = Vec::new();
    for route in definitions.routes.iter().filter(|route| route.enabled) {
        let Some(provider) = definitions.providers.iter().find(|provider| provider.id == route.provider_id && provider.enabled) else { continue; };
        let caps = &route.capabilities;
        let known = |key: &str| route.capability_sources.as_ref().is_some_and(|sources| {
            sources.get(key).is_some_and(|source| *source != CapabilitySource::Unknown)
        });
        let levels = ["low", "medium", "high", "xhigh", "max"];
        let efforts_known = known("reasoningEfforts");
        let disable_known = known("canDisableReasoning");
        let supported = levels.iter().copied().filter(|level| caps.reasoning_efforts.iter().any(|item| item == *level)).collect::<Vec<&str>>();
        let mut entry = Map::new();
        entry.insert("id".into(), json!(route.alias));
        entry.insert("name".into(), json!(route.alias));
        entry.insert("vendor".into(), json!(if tool == "codebuddy-cn" { "user" } else { &provider.name }));
        entry.insert("url".into(), json!(format!("{base}/v1/chat/completions")));
        entry.insert("apiKey".into(), json!(token));
        if known("contextWindow") && caps.context_window.is_some() { entry.insert("maxInputTokens".into(), json!(caps.context_window)); }
        if known("maxOutputTokens") && caps.max_output_tokens.is_some() { entry.insert("maxOutputTokens".into(), json!(caps.max_output_tokens)); }
        if known("tools") { entry.insert("supportsToolCall".into(), json!(caps.tools)); }
        if known("inputModalities") { entry.insert("supportsImages".into(), json!(caps.input_modalities.iter().any(|item| item == "image"))); }
        if known("reasoning") { entry.insert("supportsReasoning".into(), json!(caps.reasoning)); }
        let mut thinking = Map::new();
        if efforts_known {
            thinking.insert("minimal".into(), Value::Null);
            for level in levels {
                thinking.insert(level.into(), json!(if supported.contains(&level) { level } else { "" }));
            }
            for (key, value) in thinking.iter_mut() {
                if key != "minimal" && value.as_str() == Some("") { *value = Value::Null; }
            }
        }
        if disable_known { thinking.insert("off".into(), json!(if caps.can_disable_reasoning { "none" } else { "" })); }
        if effort_or_disable_known(efforts_known, disable_known, caps.reasoning) {
            let mut reasoning = Map::new();
            if efforts_known {
                reasoning.insert("supportedEfforts".into(), json!(supported));
                reasoning.insert("defaultEffort".into(), json!(if supported.contains(&"high") { "high" } else { supported.last().copied().unwrap_or("") }));
                for (key, value) in reasoning.iter_mut() {
                    if key == "defaultEffort" && value.as_str() == Some("") { *value = Value::Null; }
                }
            }
            if disable_known { reasoning.insert("canDisableThinking".into(), json!(caps.can_disable_reasoning)); }
            entry.insert("reasoning".into(), Value::Object(reasoning));
            entry.insert("thinkingLevelMap".into(), Value::Object(thinking));
        }
        if tool != "codebuddy-cn" {
            let mut managed = Map::new();
            let caps_value = serde_json::to_value(caps).unwrap_or(json!({}));
            if let Some(object) = caps_value.as_object() {
                for (key, value) in object {
                    if known(key) { managed.insert(key.clone(), value.clone()); }
                }
            }
            entry.insert("buddyMuxCapabilities".into(), Value::Object(managed));
        }
        entry.insert("buddyMuxOwner".into(), json!(owner));
        entries.push(Value::Object(entry));
    }
    entries
}

fn effort_or_disable_known(efforts: bool, disable: bool, reasoning: bool) -> bool {
    reasoning && (efforts || disable)
}

/// 按 owner 合并配置（增量投影）。
fn project_config(input: &Value, entries: &[Value], owner: &str) -> AppResult<Value> {
    let array_input = input.is_array();
    let (source, available) = if array_input {
        (input.as_array().ok_or(AppError::InvalidConfig)?.clone(), None)
    } else {
        let object = input.as_object().ok_or(AppError::InvalidConfig)?;
        let models = match object.get("models") { Some(Value::Array(items)) => items.clone(), Some(_) => return Err(AppError::InvalidConfig), None => vec![] };
        let available = match object.get("availableModels") {
            Some(Value::Array(items)) if items.iter().all(Value::is_string) => Some(items.iter().filter_map(Value::as_str).map(str::to_owned).collect::<Vec<_>>()),
            Some(_) => return Err(AppError::InvalidConfig),
            None => None,
        };
        (models, available)
    };
    if entries.iter().any(|entry| entry.get("id").and_then(Value::as_str).unwrap_or_default().is_empty()) { return Err(AppError::InvalidConfig); }
    let wanted = entries.iter().filter_map(|entry| entry.get("id").and_then(Value::as_str).map(str::to_owned)).collect::<std::collections::HashSet<_>>();
    assert_ownership(&source, &wanted, owner, "duplicate_id")?;
    let mut own = HashMap::new();
    let mut own_ids = std::collections::HashSet::new();
    let mut models = Vec::new();
    for existing in source {
        if existing.get("buddyMuxOwner").and_then(Value::as_str) == Some(owner) {
            if let Some(id) = existing.get("id").and_then(Value::as_str) { own.insert(id.to_owned(), existing.clone()); own_ids.insert(id.to_owned()); }
        } else {
            models.push(existing.clone());
        }
    }
    let foreign = models.iter().filter_map(|model| model.get("id").and_then(Value::as_str).map(str::to_owned)).collect::<std::collections::HashSet<_>>();
    for entry in entries {
        let id = entry.get("id").and_then(Value::as_str).unwrap_or_default().to_owned();
        let mut merged = Map::new();
        if let Some(previous) = own.get(&id).and_then(Value::as_object) {
            for (key, value) in previous { if !MANAGED_FIELDS.contains(&key.as_str()) { merged.insert(key.clone(), value.clone()); } }
        }
        if let Some(object) = entry.as_object() { for (key, value) in object { merged.insert(key.clone(), value.clone()); } }
        merged.insert("buddyMuxOwner".into(), json!(owner));
        models.push(Value::Object(merged));
    }
    if array_input { return Ok(Value::Array(models)); }
    let mut result = input.as_object().cloned().ok_or(AppError::InvalidConfig)?;
    result.insert("models".into(), Value::Array(models));
    if let Some(list) = available {
        if !list.is_empty() {
            let mut next = Vec::new();
            for id in list { if !own_ids.contains(&id) || foreign.contains(&id) { next.push(id); } }
            for entry in entries { if let Some(id) = entry.get("id").and_then(Value::as_str) { next.push(id.to_owned()); } }
            next.sort(); next.dedup();
            result.insert("availableModels".into(), json!(next));
        }
    }
    Ok(Value::Object(result))
}

fn assert_ownership(models: &[Value], ids: &std::collections::HashSet<String>, owner: &str, scope: &str) -> AppResult<()> {
    let mut conflicts = Vec::new();
    for model in models {
        let Some(id) = model.get("id").and_then(Value::as_str) else { continue; };
        if !ids.contains(id) { continue; }
        let marker = model.get("buddyMuxOwner").and_then(Value::as_str);
        if marker == Some(owner) { continue; }
        let reason = match model.get("buddyMuxOwner") {
            None | Some(Value::Null) => "missing_owner",
            Some(Value::String(value)) if value.is_empty() => "missing_owner",
            Some(Value::String(_)) => "different_owner",
            _ => "invalid_owner",
        };
        if !conflicts.iter().any(|item: &Value| item.get("id").and_then(Value::as_str) == Some(id) && item.get("reason").and_then(Value::as_str) == Some(reason)) {
            conflicts.push(json!({ "id": id, "reason": reason }));
        }
    }
    if conflicts.is_empty() { Ok(()) } else {
        Err(AppError::ConfigConflictDetails(json!({
            "kind": "model_ownership_conflict",
            "scope": scope,
            "conflicts": conflicts,
        })))
    }
}

/// 核验历史归属：只在回执、唯一 ID、网关地址及令牌同时匹配时恢复缺失标记。
fn recover_ownership(input: &Value, owner: &str, history: Option<&OwnershipHistory<'_>>) -> AppResult<(Value, Vec<String>)> {
    let mut normalized = input.clone(); // 仅内存恢复后的配置
    let Some(history) = history else { return Ok((normalized, vec![])); };
    let models = if normalized.is_array() { normalized.as_array_mut() } else { normalized.get_mut("models").and_then(Value::as_array_mut) }; // 待核验模型
    let Some(models) = models else { return Ok((normalized, vec![])); };
    let ids = history.models.iter().map(|model| model.id.clone()).collect::<std::collections::HashSet<_>>(); // 历史托管模型标识
    let mut repaired = Vec::new(); // 可安全恢复的模型
    for id in &ids {
        if models.iter().filter(|model| model.get("id").and_then(Value::as_str) == Some(id)).count() > 1 {
            return Err(AppError::ConfigConflictDetails(json!({"kind":"model_ownership_conflict", "scope":"managed_history", "conflicts":[{"id":id,"reason":"invalid_owner"}]})));
        }
    }
    for model in models.iter_mut() {
        let Some(id) = model.get("id").and_then(Value::as_str).map(str::to_owned) else { continue; };
        let missing = model.get("buddyMuxOwner").is_none_or(|marker| marker.is_null() || marker.as_str() == Some("")); // 标记是否缺失
        if ids.contains(&id) && missing && !history.token.is_empty()
            && model.get("url").and_then(Value::as_str) == Some(history.url.as_str())
            && model.get("apiKey").and_then(Value::as_str) == Some(history.token)
        {
            model.as_object_mut().ok_or(AppError::InvalidConfig)?.insert("buddyMuxOwner".into(), json!(owner));
            repaired.push(id);
        }
    }
    assert_ownership(models, &ids, owner, "managed_history")?;
    repaired.sort();
    Ok((normalized, repaired))
}

/// 读取并比较目标配置（只读预览）。
fn inspect_target_config(path: &str, entries: &[Value], owner: &str, history: Option<&OwnershipHistory<'_>>) -> AppResult<ConfigPreview> {
    let original = read_optional(path)?;
    let parsed = parse_config(original.as_deref())?;
    let (normalized, repaired) = recover_ownership(&parsed, owner, history)?; // 已核验配置与待恢复列表
    let models = normalized.as_array().cloned().or_else(|| normalized.get("models").and_then(Value::as_array).cloned()).unwrap_or_default();
    let projected = project_config(&normalized, entries, owner)?;
    let own_before = models.iter().filter(|model| model.get("buddyMuxOwner").and_then(Value::as_str) == Some(owner))
        .filter_map(|model| model.get("id").and_then(Value::as_str).map(str::to_owned)).collect::<std::collections::HashSet<_>>();
    let mut added = Vec::new(); let mut updated = Vec::new(); let mut unchanged = Vec::new();
    for entry in entries {
        let id = entry.get("id").and_then(Value::as_str).unwrap_or_default().to_owned();
        if !own_before.contains(&id) { added.push(id); }
        else {
            let previous = models.iter().find(|model| model.get("id").and_then(Value::as_str) == Some(&id)).cloned().unwrap_or(json!({}));
            let mut merged = Map::new();
            if let Some(object) = previous.as_object() { for (key, value) in object { if !MANAGED_FIELDS.contains(&key.as_str()) { merged.insert(key.clone(), value.clone()); } } }
            if let Some(object) = entry.as_object() { for (key, value) in object { merged.insert(key.clone(), value.clone()); } }
            merged.insert("buddyMuxOwner".into(), json!(owner));
            if Value::Object(merged) == previous && !repaired.contains(&id) { unchanged.push(id); } else { updated.push(id); }
        }
    }
    let wanted = entries.iter().filter_map(|entry| entry.get("id").and_then(Value::as_str).map(str::to_owned)).collect::<std::collections::HashSet<_>>();
    let mut removed = own_before.into_iter().filter(|id| !wanted.contains(id)).collect::<Vec<_>>();
    removed.sort(); added.sort(); updated.sort(); unchanged.sort();
    Ok(ConfigPreview {
        baseline_hash: original.as_deref().map(sha256_hex),
        exists: original.is_some(),
        added, removed, updated, unchanged, repaired,
        changed: canonical_json(&projected) != canonical_json(&parsed),
    })
}

/// 原子提交目标配置（写入确认）。
fn commit_target_config(path: &str, entries: &[Value], owner: &str, baseline: Option<&str>, history: Option<&OwnershipHistory<'_>>) -> AppResult<Written> {
    let target = Path::new(path);
    let lock_path = format!("{path}.lock");
    let lock = platform_fs::create_private_file(Path::new(&lock_path))
        .map_err(|error| match error.kind() {
            std::io::ErrorKind::AlreadyExists => AppError::ConfigLocked,
            std::io::ErrorKind::NotFound => AppError::ConfigDirectoryMissing,
            _ => AppError::ConfigIo,
        })?;
    let mut temporary: Option<PathBuf> = None;
    let mut backup: Option<String> = None;
    let result = (|| {
        assert_safe_target(target)?;
        let original = read_optional(path)?;
        if original.is_none() && entries.is_empty() { return Err(AppError::EmptyProjection); }
        if original.as_deref().map(sha256_hex).as_deref() != baseline { return Err(AppError::ConfigChanged); }
        let parsed = parse_config(original.as_deref())?;
        let (normalized, _) = recover_ownership(&parsed, owner, history)?; // 持锁重新核验的配置
        let projected = project_config(&normalized, entries, owner)?;
        if canonical_json(&projected) == canonical_json(&parsed) { return Ok(Written { backup_path: None }); }
        if let Some(bytes) = &original {
            let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
            let backup_path = format!("{path}.backup-{stamp}-{}", Uuid::new_v4());
            write_exclusive(Path::new(&backup_path), bytes)?;
            backup = Some(backup_path);
        }
        let temp = PathBuf::from(format!("{path}.{}.tmp", Uuid::new_v4()));
        let text = format!("{}\n", serde_json::to_string_pretty(&projected).map_err(|_| AppError::ConfigIo)?);
        write_exclusive(&temp, text.as_bytes())?;
        temporary = Some(temp.clone());
        if read_optional(path)?.as_deref().map(sha256_hex).as_deref() != original.as_deref().map(sha256_hex).as_deref() { return Err(AppError::ConfigChanged); }
        assert_safe_target(target)?;
        fs::rename(&temp, target).map_err(|_| AppError::ConfigIo)?;
        temporary = None;
        Ok(Written { backup_path: backup })
    })();
    if let Some(temp) = temporary { let _ = fs::remove_file(temp); }
    drop(lock);
    let _ = fs::remove_file(&lock_path);
    result
}

struct Written { backup_path: Option<String> }

fn write_exclusive(path: &Path, bytes: &[u8]) -> AppResult<()> {
    use std::io::Write;
    let mut file = platform_fs::create_private_file(path).map_err(|_| AppError::ConfigIo)?;
    file.write_all(bytes).and_then(|_| file.sync_all()).map_err(|_| AppError::ConfigIo)
}

fn assert_safe_target(path: &Path) -> AppResult<()> {
    match platform_fs::assert_regular_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::InvalidInput => Err(AppError::ConfigPathUnsafe),
        Err(error) if error.kind() == std::io::ErrorKind::PermissionDenied => Err(AppError::ConfigPermissionDenied),
        Err(_) => Err(AppError::ConfigIo),
    }
}

fn read_optional(path: &str) -> AppResult<Option<Vec<u8>>> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) if error.kind() == std::io::ErrorKind::PermissionDenied => Err(AppError::ConfigPermissionDenied),
        Err(_) => Err(AppError::ConfigIo),
    }
}

fn parse_config(original: Option<&[u8]>) -> AppResult<Value> {
    let Some(bytes) = original else { return Ok(json!({ "models": [] })) };
    let text = String::from_utf8_lossy(bytes).trim_start_matches('\u{feff}').trim().to_owned();
    if text.is_empty() { return Ok(json!({ "models": [] })); }
    serde_json::from_str(&text).map_err(|_| AppError::InvalidConfig)
}

fn canonical_path(input: &str) -> AppResult<String> {
    if !Path::new(input).is_absolute() || input.chars().any(|c| c.is_control()) || !input.ends_with(".json") { return Err(AppError::ConfigPathUnsafe); }
    let path = PathBuf::from(input);
    assert_safe_target(&path)?;
    match fs::symlink_metadata(&path) {
        Ok(_) => return fs::canonicalize(&path).map(|p| p.to_string_lossy().into_owned()).map_err(|_| AppError::ConfigPathUnsafe),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {},
        Err(_) => return Err(AppError::ConfigIo),
    }
    let mut ancestor = path.parent().ok_or(AppError::ConfigPathUnsafe)?;
    let mut suffix = vec![path.file_name().ok_or(AppError::ConfigPathUnsafe)?.to_os_string()];
    loop {
        if let Ok(resolved) = fs::canonicalize(ancestor) {
            let mut result = resolved;
            for part in suffix.iter().rev() { result.push(part); }
            return Ok(result.to_string_lossy().into_owned());
        }
        let parent = ancestor.parent().ok_or(AppError::ConfigPathUnsafe)?;
        suffix.push(ancestor.file_name().ok_or(AppError::ConfigPathUnsafe)?.to_os_string());
        ancestor = parent;
    }
}

fn path_identity(path: &str) -> String {
    path.to_lowercase()
}

fn validate_text(value: &str) -> AppResult<()> {
    if value.trim().is_empty() || value.trim().encode_utf16().count() > 512 { Err(AppError::InvalidInput) } else { Ok(()) }
}

fn validate_tool(tool: &str) -> AppResult<()> {
    if tool == "workbuddy" || tool == "codebuddy-cn" { Ok(()) } else { Err(AppError::InvalidInput) }
}

fn digest_json<T: Serialize>(value: &T) -> String {
    sha256_hex(serde_json::to_string(value).unwrap_or_default().as_bytes())
}

fn canonical_json(value: &Value) -> String {
    serde_json::to_string(value).unwrap_or_default()
}

fn sha256_hex(bytes: &[u8]) -> String {
    super::hash::sha256_hex(bytes)
}

fn now_millis() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

fn now_iso() -> String {
    format_iso8601_utc(SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis())
}

fn format_iso8601_utc(milliseconds: u128) -> String {
    let seconds = (milliseconds / 1_000) as i64;
    let millis = milliseconds % 1_000;
    let days = seconds.div_euclid(86_400);
    let day_seconds = seconds.rem_euclid(86_400);

    let shifted_days = days + 719_468;
    let era = shifted_days.div_euclid(146_097);
    let day_of_era = shifted_days - era * 146_097;
    let year_of_era = (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let mut year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_prime + 2) / 5 + 1;
    let month = month_prime + if month_prime < 10 { 3 } else { -9 };
    year += i64::from(month <= 2);
    let hour = day_seconds / 3_600;
    let minute = day_seconds % 3_600 / 60;
    let second = day_seconds % 60;

    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

#[allow(dead_code)]
fn duration() -> Duration { Duration::from_secs(1) }

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::models::{Capabilities, ModelRoute, Provider, ProviderProtocol};

    /// 硬链接原配置不能预览或提交，也不能被覆盖、授权或生成备份。
    #[test]
    fn rejects_hardlinked_target_without_changes() {
        let dir = std::env::temp_dir().join(format!("buddymux-target-links-{}", Uuid::new_v4())); // 隔离工具目录
        fs::create_dir(&dir).unwrap();
        let original = dir.join("original.json"); // 不应被修改的原始文件
        let linked = dir.join("models.json"); // 隔离硬链接目标
        fs::write(&original, b"{\"models\":[]}").unwrap();
        fs::hard_link(&original, &linked).unwrap();
        let path = linked.to_string_lossy(); // 目标路径文本
        assert_eq!(canonical_path(&path).unwrap_err().code(), "CONFIG_PATH_UNSAFE");
        assert_eq!(commit_target_config(&path, &[], "fixture", None, None).err().unwrap().code(), "CONFIG_PATH_UNSAFE");
        assert_eq!(fs::read(&original).unwrap(), b"{\"models\":[]}");
        assert!(!PathBuf::from(format!("{path}.lock")).exists());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn formats_receipt_time_as_iso8601_utc() {
        assert_eq!(format_iso8601_utc(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(format_iso8601_utc(1_795_590_920_123), "2026-11-25T07:15:20.123Z");
        assert_eq!(format_iso8601_utc(1_709_164_800_000), "2024-02-29T00:00:00.000Z");
    }

    fn fixture_definitions() -> Definitions {
        Definitions {
            providers: vec![Provider {
                id: "p".into(), code: "mock".into(), name: "Mock Provider".into(),
                endpoint: "http://127.0.0.1:1".into(), protocol: ProviderProtocol::Chat, enabled: true,
                credential_ref: Some("upstream-ref".into()), header_names: vec![], has_credentials: true,
                ua_allowlist: None,
            }],
            routes: vec![ModelRoute {
                id: "r".into(), provider_id: "p".into(), alias: "mock/chat".into(), model_code: "chat".into(),
                upstream_model_id: "upstream".into(), name: "Mock Chat".into(), enabled: true,
                capabilities: Capabilities { reasoning: true, reasoning_efforts: vec!["low".into(), "high".into()], ..Default::default() },
                capability_sources: None,
            }],
        }
    }

    /// CodeBuddy 仅投影已声明的上下文档位，未知窗口不伪造默认值。
    #[test]
    fn codebuddy_projects_known_context_window_only() {
        let mut definitions = fixture_definitions();
        definitions.routes[0].capabilities.context_window = Some(64000);
        definitions.routes[0].capability_sources = Some(std::collections::BTreeMap::from([
            ("contextWindow".into(), crate::core::models::CapabilitySource::Upstream),
        ]));
        let entries = create_entries(&definitions, "gateway-token", "owner", "http://127.0.0.1:12322", "codebuddy-cn");
        assert_eq!(entries[0]["maxInputTokens"], 64000);
        assert!(entries[0].get("contextWindow").is_none());
        definitions.routes[0].capabilities.context_window = None;
        let entries = create_entries(&definitions, "gateway-token", "owner", "http://127.0.0.1:12322", "codebuddy-cn");
        assert!(entries[0].get("maxInputTokens").is_none());
    }

    /// CodeBuddy 工具调用能力保留已知布尔值，未知来源则省略字段。
    #[test]
    fn codebuddy_tool_capability_projects_known_values_only() {
        let mut definitions = fixture_definitions();
        definitions.routes[0].capabilities.tools = true;
        let entries = create_entries(&definitions, "gateway-token", "owner", "http://127.0.0.1:12322", "codebuddy-cn");
        assert!(entries[0].get("supportsToolCall").is_none());

        definitions.routes[0].capability_sources = Some(std::collections::BTreeMap::from([
            ("tools".into(), crate::core::models::CapabilitySource::Manual),
        ]));
        let entries = create_entries(&definitions, "gateway-token", "owner", "http://127.0.0.1:12322", "codebuddy-cn");
        assert_eq!(entries[0]["supportsToolCall"], true);

        definitions.routes[0].capabilities.tools = false;
        definitions.routes[0].capability_sources = Some(std::collections::BTreeMap::from([
            ("tools".into(), crate::core::models::CapabilitySource::Upstream),
        ]));
        let entries = create_entries(&definitions, "gateway-token", "owner", "http://127.0.0.1:12322", "codebuddy-cn");
        assert_eq!(entries[0]["supportsToolCall"], false);
    }

    /// 预览令牌绑定、owner 投影、原文备份与源码外部变更拒绝。
    #[test]
    fn target_preview_and_commit_are_bound_and_isolated() {
        let dir = std::env::temp_dir().join(format!("buddymux-targets-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("models.json");
        let repo = Arc::new(Mutex::new(Repository::open(Path::new(":memory:")).unwrap()));
        repo.lock().replace_definitions(&fixture_definitions()).unwrap();
        let manager = TargetManager::new(repo.clone(), "gateway-token".into(), "demo".into(), path.to_string_lossy().into_owned(), 12322);
        assert!(repo.lock().targets().unwrap().is_empty());
        manager.create(&json!({"name":"Fixture", "tool":"workbuddy", "path":path.to_string_lossy(), "selection":{"mode":"all","routeIds":[]}})).unwrap();
        let id = repo.lock().targets().unwrap()[0].id.clone();
        let preview: Value = serde_json::from_value(manager.preview(&id, &json!({})).unwrap()).unwrap();
        assert_eq!(preview["added"], json!(["mock/chat"]));
        let approval = preview["approvalId"].as_str().unwrap().to_owned();
        manager.commit(&id, &json!({ "approvalId": approval })).unwrap();
        let text = fs::read_to_string(&path).unwrap();
        let saved: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(saved["models"][0]["apiKey"], "gateway-token");
        assert_eq!(saved["models"][0]["buddyMuxOwner"], repo.lock().installation_id);
        assert_eq!(saved["models"][0]["url"], "http://127.0.0.1:12322/v1/chat/completions");
        assert!(!text.contains("upstream-ref"));
        assert_eq!(repo.lock().versions().unwrap().synced, None);
        assert!(repo.lock().targets().unwrap()[0].receipt.is_some());

        let preview = manager.preview(&id, &json!({})).unwrap();
        fs::write(&path, b"{\"models\":[]}").unwrap();
        let error = manager.commit(&id, &json!({ "approvalId": preview["approvalId"] })).unwrap_err();
        assert_eq!(error.code(), "CONFIG_CHANGED");
        fs::remove_dir_all(&dir).unwrap();
    }

    /// 选择字段序列化与归属冲突详情对齐前端契约。
    #[test]
    fn selection_uses_camel_case_and_conflict_has_details() {
        let selection = TargetSelection { mode: "selected".into(), route_ids: vec!["r".into()] };
        assert_eq!(serde_json::to_value(&selection).unwrap()["routeIds"], json!(["r"]));
        let dir = std::env::temp_dir().join(format!("buddymux-targets-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("models.json");
        fs::write(&path, json!({ "models": [{ "id": "mock/chat" }] }).to_string()).unwrap();
        let repo = Arc::new(Mutex::new(Repository::open(Path::new(":memory:")).unwrap()));
        repo.lock().replace_definitions(&fixture_definitions()).unwrap();
        let manager = TargetManager::new(repo.clone(), "gateway-token".into(), "demo".into(), path.to_string_lossy().into_owned(), 12322);
        assert!(repo.lock().targets().unwrap().is_empty());
        manager.create(&json!({"name":"Fixture", "tool":"workbuddy", "path":path.to_string_lossy(), "selection":{"mode":"all","routeIds":[]}})).unwrap();
        let id = repo.lock().targets().unwrap()[0].id.clone();
        let error = manager.preview(&id, &json!({})).unwrap_err();
        assert_eq!(error.code(), "CONFIG_CONFLICT");
        let public = error.public();
        assert_eq!(public.details.as_ref().unwrap()["kind"], "model_ownership_conflict");
        assert_eq!(public.details.as_ref().unwrap()["scope"], "duplicate_id");
        assert_eq!(public.details.as_ref().unwrap()["conflicts"][0]["reason"], "missing_owner");
        fs::remove_dir_all(&dir).unwrap();
    }

    /// 客户端丢标记可确认恢复；取消、证据变化及历史清理不能绕过保护。
    #[test]
    fn missing_marker_repair_requires_receipt_fingerprint_and_confirmation() {
        let dir = std::env::temp_dir().join(format!("buddymux-repair-{}", Uuid::new_v4())); // 隔离配置目录
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("models.json"); // 隔离配置路径
        let repo = Arc::new(Mutex::new(Repository::open(Path::new(":memory:")).unwrap())); // 内存仓储
        repo.lock().replace_definitions(&fixture_definitions()).unwrap();
        let manager = TargetManager::new(repo.clone(), "fixture-token".into(), "demo".into(), path.to_string_lossy().into_owned(), 12322); // 隔离目标管理器
        manager.create(&json!({"name":"Fixture","tool":"codebuddy-cn","path":path.to_string_lossy(),"selection":{"mode":"all","routeIds":[]}})).unwrap();
        let id = repo.lock().targets().unwrap()[0].id.clone(); // 目标标识
        let first = manager.preview(&id, &json!({})).unwrap(); // 首次写入预览
        manager.commit(&id, &json!({"approvalId":first["approvalId"]})).unwrap();
        let mut edited: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap(); // 客户端编辑后的配置
        edited["models"][0].as_object_mut().unwrap().remove("buddyMuxOwner");
        edited["models"][0]["clientExtra"] = json!("keep");
        edited["qaSentinel"] = json!("keep");
        let raw = edited.to_string(); // 编辑后原文字节
        fs::write(&path, &raw).unwrap();
        let preview = manager.preview(&id, &json!({})).unwrap(); // 恢复预览
        assert_eq!(preview["repaired"], json!(["mock/chat"]));
        assert_eq!(preview["updated"], json!(["mock/chat"]));
        assert_eq!(fs::read_to_string(&path).unwrap(), raw);
        assert_eq!(manager.commit(&id, &json!({"approvalId":preview["approvalId"]})).unwrap_err().code(), "OWNERSHIP_REPAIR_CONFIRMATION_REQUIRED");
        assert_eq!(fs::read_to_string(&path).unwrap(), raw);
        let preview = manager.preview(&id, &json!({})).unwrap(); // 重新批准恢复
        fs::write(&path, format!("{raw}\n")).unwrap();
        assert_eq!(manager.commit(&id, &json!({"approvalId":preview["approvalId"],"confirmRepair":true})).unwrap_err().code(), "CONFIG_CHANGED");
        fs::write(&path, &raw).unwrap();
        let preview = manager.preview(&id, &json!({})).unwrap(); // 最终恢复预览
        manager.commit(&id, &json!({"approvalId":preview["approvalId"],"confirmRepair":true})).unwrap();
        let saved: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap(); // 恢复后的配置
        assert_eq!(saved["models"][0]["buddyMuxOwner"], repo.lock().installation_id);
        assert_eq!(saved["models"][0]["clientExtra"], "keep");
        assert_eq!(saved["qaSentinel"], "keep");
        let backup = repo.lock().targets().unwrap()[0].receipt.as_ref().unwrap().backup_path.clone().unwrap(); // 原文备份
        assert_eq!(fs::read_to_string(backup).unwrap(), raw);
        manager.update(&id, &json!({"selection":{"mode":"selected","routeIds":[]}})).unwrap();
        for (field, value) in [("url",json!("http://127.0.0.1:1/v1/chat/completions")), ("apiKey",json!("other-fixture")), ("buddyMuxOwner",json!("another-install")), ("buddyMuxOwner",json!(17))] {
            let mut unsafe_config = edited.clone(); // 归属或连接信息不匹配的配置
            unsafe_config["models"][0][field] = value;
            let unsafe_raw = unsafe_config.to_string(); // 冲突原文
            fs::write(&path, &unsafe_raw).unwrap();
            for clear in [false, true] {
                let error = manager.preview(&id, &json!({"clear":clear})).unwrap_err().public(); // 历史冲突错误
                assert_eq!(error.code, "CONFIG_CONFLICT");
                assert_eq!(error.details.unwrap()["scope"], "managed_history");
                assert!(!error.message.contains("fixture-token"));
                assert_eq!(fs::read_to_string(&path).unwrap(), unsafe_raw);
            }
        }
        fs::write(&path, &raw).unwrap();
        let clear = manager.preview(&id, &json!({"clear":true})).unwrap(); // 清理历史模型预览
        assert_eq!(clear["removed"], json!(["mock/chat"]));
        assert_eq!(clear["repaired"], json!(["mock/chat"]));
        manager.commit(&id, &json!({"approvalId":clear["approvalId"],"confirmEmpty":true,"confirmRepair":true})).unwrap();
        assert!(repo.lock().targets().unwrap().is_empty());
        let saved: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap(); // 清理后配置
        assert_eq!(saved["models"], json!([]));
        assert_eq!(saved["qaSentinel"], "keep");
        fs::remove_dir_all(dir).unwrap();
    }

    /// 没有本目标回执时不能仅凭匹配的连接信息接管，重复 ID 同样拒绝。
    #[test]
    fn repair_never_adopts_unknown_or_duplicate_entries() {
        let input = json!({"models":[{"id":"mock/chat","url":"http://127.0.0.1:12322/v1/chat/completions","apiKey":"fixture-token"}]}); // 未知条目
        let entries = vec![json!({"id":"mock/chat","buddyMuxOwner":"owner"})]; // 本次期望条目
        let (normalized, repaired) = recover_ownership(&input, "owner", None).unwrap(); // 无证据核验结果
        assert!(repaired.is_empty());
        assert!(project_config(&normalized, &entries, "owner").is_err());
        let models = vec![TargetModel { id: "mock/chat".into(), provider_id: "p".into() }]; // 历史模型证据
        let history = OwnershipHistory { models: &models, url:"http://127.0.0.1:12322/v1/chat/completions".into(), token:"fixture-token" }; // 历史归属证据
        let duplicate = json!([input["models"][0], input["models"][0]]); // 重复标识条目
        assert!(recover_ownership(&duplicate, "owner", Some(&history)).is_err());
        let (normalized, repaired) = recover_ownership(&json!([input["models"][0]]), "owner", Some(&history)).unwrap(); // 数组根配置恢复结果
        assert_eq!(repaired, vec!["mock/chat"]);
        assert_eq!(normalized[0]["buddyMuxOwner"], "owner");
    }

    /// 空投影清理需要显式确认。
    #[test]
    fn empty_projection_requires_confirmation() {
        let dir = std::env::temp_dir().join(format!("buddymux-targets-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("models.json");
        let repo = Arc::new(Mutex::new(Repository::open(Path::new(":memory:")).unwrap()));
        repo.lock().replace_definitions(&Definitions { providers: vec![], routes: vec![] }).unwrap();
        let manager = TargetManager::new(repo.clone(), "gateway-token".into(), "demo".into(), path.to_string_lossy().into_owned(), 12322);
        assert!(repo.lock().targets().unwrap().is_empty());
        manager.create(&json!({"name":"Fixture", "tool":"workbuddy", "path":path.to_string_lossy(), "selection":{"mode":"all","routeIds":[]}})).unwrap();
        let id = repo.lock().targets().unwrap()[0].id.clone();
        fs::write(&path, format!("{}\n", json!({ "models": [{ "id": "mock/chat", "buddyMuxOwner": repo.lock().installation_id }] }))).unwrap();
        let preview = manager.preview(&id, &json!({})).unwrap();
        let approval = preview["approvalId"].clone();
        assert_eq!(manager.commit(&id, &json!({ "approvalId": approval })).unwrap_err().code(), "EMPTY_CONFIRMATION_REQUIRED");
        let preview = manager.preview(&id, &json!({})).unwrap();
        manager.commit(&id, &json!({ "approvalId": preview["approvalId"], "confirmEmpty": true })).unwrap();
        fs::remove_dir_all(&dir).unwrap();
    }
}
