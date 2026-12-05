//! 业务数据模型（业务中文名见各字段注释），字段序列化形状对齐 TypeScript contracts。
//! 对外状态绝不包含 credentialRef / credentialBundle / 上游 Key。
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// 能力来源：手工 / 上游声明 / 本地目录 / 未知
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CapabilitySource {
    Manual,
    Upstream,
    Catalog,
    Unknown,
}

/// 模型能力声明（能力集合）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    /// 上下文窗口（可空）
    pub context_window: Option<i64>,
    /// 最大输出 Token（可空）
    pub max_output_tokens: Option<i64>,
    /// 输入模态（输入形式集合）
    pub input_modalities: Vec<String>,
    /// 输出模态（输出形式集合）
    pub output_modalities: Vec<String>,
    /// 工具调用支持（工具能力）
    pub tools: bool,
    /// 推理支持（思考能力）
    pub reasoning: bool,
    /// 可用思考强度（强度集合）
    pub reasoning_efforts: Vec<String>,
    /// 可否关闭推理（思考可关闭标志）
    pub can_disable_reasoning: bool,
}

impl Default for Capabilities {
    fn default() -> Self {
        Self {
            context_window: None,
            max_output_tokens: None,
            input_modalities: vec!["text".into()],
            output_modalities: vec!["text".into()],
            tools: false,
            reasoning: false,
            reasoning_efforts: vec![],
            can_disable_reasoning: false,
        }
    }
}

/// 凭据包（上游密钥与自定义头），明文存于配置数据库，不进入公开状态。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CredentialBundle {
    /// 上游 API 密钥（上游密钥）
    #[serde(rename = "apiKey")]
    pub api_key: String,
    /// 自定义请求头（请求头集合）
    pub headers: BTreeMap<String, String>,
}

/// Provider 协议：chat / responses
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderProtocol {
    Chat,
    Responses,
}

fn default_protocol() -> ProviderProtocol {
    ProviderProtocol::Chat
}

/// Provider（上游提供方）持久化定义
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Provider {
    pub id: String,
    pub code: String,
    pub name: String,
    pub endpoint: String,
    pub protocol: ProviderProtocol,
    pub enabled: bool,
    /// 凭据引用（凭据库引用标识），公开状态必须剔除
    pub credential_ref: Option<String>,
    /// 头名称集合（头名列表）
    pub header_names: Vec<String>,
    /// 是否有凭据（凭据存在标志）
    pub has_credentials: bool,
    /// 出站客户端标识（首项生效；兼容历史多值字段）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ua_allowlist: Option<Vec<String>>,
}

/// Provider 创建入参（上游创建输入）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProviderInput {
    pub code: String,
    pub name: String,
    pub endpoint: String,
    #[serde(default = "default_protocol")]
    pub protocol: ProviderProtocol,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub ua_allowlist: Option<Vec<String>>,
    #[serde(default)]
    pub api_key: Option<String>,
    #[serde(default)]
    pub headers: Option<BTreeMap<String, String>>,
}

/// Provider 更新入参（上游更新输入）
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProviderUpdate {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub endpoint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub protocol: Option<ProviderProtocol>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
    #[serde(rename = "apiKey", skip_serializing_if = "Option::is_none")]
    pub api_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub headers: Option<BTreeMap<String, String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ua_allowlist: Option<Vec<String>>,
}

/// 路由创建入参（模型路由创建输入）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RouteInput {
    pub provider_id: String,
    pub model_code: String,
    pub upstream_model_id: String,
    pub name: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// 显式提交的能力字段，保留缺省与空值的区别。
    #[serde(default)]
    pub capabilities: BTreeMap<String, serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capability_sources: Option<BTreeMap<String, CapabilitySource>>,
    /// 模型发现时使用的上游地址，用于防止提交过期结果。
    pub discovery_endpoint: Option<String>,
}

fn default_true() -> bool {
    true
}

/// 路由更新入参（模型路由更新输入）
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutePatch {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model_code: Option<String>,
    #[serde(rename = "upstreamModelId", skip_serializing_if = "Option::is_none")]
    pub upstream_model_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capabilities: Option<BTreeMap<String, serde_json::Value>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capability_sources: Option<BTreeMap<String, CapabilitySource>>,
    /// 模型发现时使用的上游地址。
    pub discovery_endpoint: Option<String>,
}

/// 公开 Provider（不含凭据引用）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicProvider {
    pub id: String,
    pub code: String,
    pub name: String,
    pub endpoint: String,
    pub protocol: ProviderProtocol,
    pub enabled: bool,
    pub header_names: Vec<String>,
    pub has_credentials: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ua_allowlist: Option<Vec<String>>,
}

impl From<Provider> for PublicProvider {
    fn from(p: Provider) -> Self {
        Self {
            id: p.id,
            code: p.code,
            name: p.name,
            endpoint: p.endpoint,
            protocol: p.protocol,
            enabled: p.enabled,
            header_names: p.header_names,
            has_credentials: p.has_credentials,
            ua_allowlist: p.ua_allowlist,
        }
    }
}

/// 模型路由（模型坐标）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelRoute {
    pub id: String,
    pub provider_id: String,
    /// 完整别名（providerCode/modelCode）
    pub alias: String,
    pub model_code: String,
    pub upstream_model_id: String,
    pub name: String,
    pub enabled: bool,
    pub capabilities: Capabilities,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capability_sources: Option<BTreeMap<String, CapabilitySource>>,
}

/// 定义集合（业务定义全量）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Definitions {
    pub providers: Vec<Provider>,
    pub routes: Vec<ModelRoute>,
}

/// 版本三态（保存/应用/同步版本）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Versions {
    pub saved: u64,
    pub applied: Option<u64>,
    pub synced: Option<u64>,
}

/// 网关状态（网关运行状态视图）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GatewayStatus {
    /// stopped / starting / running / stopping / error
    pub state: String,
    pub version: Option<u64>,
    pub port: u16,
    pub error: Option<String>,
    pub configuration_error: Option<String>,
}

/// 网关快照（推理运行时全量快照，含已解析凭据，只在内核与网关间流转）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuntimeSnapshot {
    pub version: u64,
    /// 本机网关 Bearer（本机令牌）
    pub token: String,
    pub providers: Vec<SnapshotProvider>,
    pub routes: Vec<ModelRoute>,
}

/// 快照中的 Provider（含已解析凭据）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotProvider {
    #[serde(flatten)]
    pub provider: Provider,
    pub credentials: CredentialBundle,
}

/// 工具目标状态（客户端接入目标）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicTarget {
    pub id: String,
    pub name: String,
    pub tool: String,
    pub path: String,
    #[serde(skip_serializing)]
    pub owner: String,
    pub revision: u64,
    pub selection: TargetSelection,
    pub receipt: Option<TargetReceipt>,
    pub legacy_synced_version: Option<u64>,
    pub desired_models: Vec<TargetModel>,
    pub needs_update: bool,
    pub last_error: Option<String>,
    /// 固定为 unverified
    pub client_refresh: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TargetSelection {
    pub mode: String,
    #[serde(default)]
    pub route_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetReceipt {
    pub projection_hash: String,
    pub models: Vec<TargetModel>,
    pub written_at: String,
    pub backup_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TargetModel {
    pub id: String,
    pub provider_id: String,
}

/// 工具目标持久化定义（工具接入目标）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientTarget {
    pub id: String,
    pub name: String,
    pub tool: String,
    pub path: String,
    pub owner: String,
    pub revision: u64,
    pub selection: TargetSelection,
    pub receipt: Option<TargetReceipt>,
    pub legacy_synced_version: Option<u64>,
}

/// 发现的上游模型（模型发现结果）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredModel {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capabilities: Option<Capabilities>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capability_sources: Option<BTreeMap<String, CapabilitySource>>,
}

/// 前端完整状态（get_state 命令返回）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppState {
    pub mode: String,
    pub providers: Vec<PublicProvider>,
    pub routes: Vec<ModelRoute>,
    pub versions: Versions,
    pub gateway: GatewayStatus,
    pub workbuddy: WorkbuddyStatus,
    pub targets: Vec<PublicTarget>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkbuddyStatus {
    pub path: String,
    pub last_backup: Option<String>,
    pub last_error: Option<String>,
    /// 固定为 unverified
    pub client_refresh: String,
}
