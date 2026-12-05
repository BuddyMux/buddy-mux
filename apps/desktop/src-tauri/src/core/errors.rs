//! 错误类型与脱敏（对外错误只输出稳定 code + 通用文案 + 白名单详情）。
use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("输入格式无效")]
    InvalidInput,
    #[error("资源不存在")]
    NotFound,
    #[error("ID、code 或完整 alias 已存在")]
    DefinitionConflict,
    #[error("端口无效")]
    InvalidPort,
    #[error("真实模式需要明确的数据与配置路径")]
    RealPathRequired,
    #[error("演示模式不可覆盖真实配置或数据路径")]
    DemoPathOverride,
    #[error("凭据库不可用")]
    CredentialStoreUnavailable,
    #[error("凭据不可用，请重新配置")]
    CredentialsMissing,
    #[error("模型发现端点已变化")]
    DiscoveryEndpointChanged,
    #[error("目标归属冲突")]
    ConfigConflict,
    #[error("目标配置中的模型归属无法安全确认，请检查冲突详情")]
    ConfigConflictDetails(serde_json::Value),
    #[error("操作失败，请重试")]
    OperationFailed,
    #[error("不支持的数据库格式")]
    UnsupportedDatabaseFormat,
    #[error("本地数据库读取或内容校验失败，已停止本次操作；未跳过异常记录。请退出 APP 并备份数据目录后检查或恢复，不要删除数据库重试")]
    DatabaseReadFailed,
    #[error("上游返回重定向，未跟随跳转")]
    DiscoveryRedirect,
    #[error("上游模型列表认证失败")]
    DiscoveryAuthFailed,
    #[error("上游不支持模型列表接口")]
    DiscoveryListUnavailable,
    #[error("读取模型列表失败")]
    DiscoveryFailed,
    #[error("上游模型列表格式无效")]
    InvalidModelList,
    #[error("配置位置必须是无别名的普通 JSON 文件")]
    ConfigPathUnsafe,
    #[error("目标配置已被另一个目标管理")]
    TargetPathConflict,
    #[error("所选模型已变化，请重新选择")]
    InvalidSelection,
    #[error("接入设置已被修改，请重新读取后保存")]
    TargetChanged,
    #[error("没有可证明归属的历史条目")]
    NoManagedEntries,
    #[error("请明确确认移除本工具的全部模型条目")]
    EmptyConfirmationRequired,
    #[error("请确认恢复预览中列出的托管标记后重新预览并提交")]
    OwnershipRepairConfirmationRequired,
    #[error("预览已失效，请重新预览后确认")]
    PreviewExpired,
    #[error("目标配置已被锁定，请稍后重试")]
    ConfigLocked,
    #[error("目标配置目录不存在")]
    ConfigDirectoryMissing,
    #[error("目标配置已被外部修改，请重新预览")]
    ConfigChanged,
    #[error("目标配置不是有效 JSON")]
    InvalidConfig,
    #[error("没有读取目标配置的权限")]
    ConfigPermissionDenied,
    #[error("无法读写目标配置")]
    ConfigIo,
    #[error("空投影不能创建目标配置")]
    EmptyProjection,
    #[error("工具配置更新未获确认，请重新预览")]
    TargetUpdateFailed,
    #[error("文件写入已完成，但记录保存失败；请检查文件，不要直接重复覆盖")]
    ReceiptSaveFailed,
    #[error("读取本地配置定义失败")]
    StateDefinitionsFailed,
    #[error("读取本地版本状态失败")]
    StateVersionsFailed,
}

/// 对外错误载荷（公开错误）
#[derive(Debug, Serialize)]
pub struct PublicError {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<serde_json::Value>,
}

impl AppError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidInput => "INVALID_INPUT",
            Self::NotFound => "NOT_FOUND",
            Self::DefinitionConflict => "DEFINITION_CONFLICT",
            Self::InvalidPort => "INVALID_PORT",
            Self::RealPathRequired => "REAL_PATH_REQUIRED",
            Self::DemoPathOverride => "DEMO_PATH_OVERRIDE",
            Self::CredentialStoreUnavailable => "CREDENTIAL_STORE_UNAVAILABLE",
            Self::CredentialsMissing => "CREDENTIALS_MISSING",
            Self::DiscoveryEndpointChanged => "DISCOVERY_ENDPOINT_CHANGED",
            Self::ConfigConflict | Self::ConfigConflictDetails(_) => "CONFIG_CONFLICT",
            Self::OperationFailed => "OPERATION_FAILED",
            Self::UnsupportedDatabaseFormat => "UNSUPPORTED_DATABASE_FORMAT",
            Self::DatabaseReadFailed => "DATABASE_READ_FAILED",
            Self::DiscoveryRedirect => "DISCOVERY_REDIRECT",
            Self::DiscoveryAuthFailed => "DISCOVERY_AUTH_FAILED",
            Self::DiscoveryListUnavailable => "DISCOVERY_LIST_UNAVAILABLE",
            Self::DiscoveryFailed => "DISCOVERY_FAILED",
            Self::InvalidModelList => "INVALID_MODEL_LIST",
            Self::ConfigPathUnsafe => "CONFIG_PATH_UNSAFE",
            Self::TargetPathConflict => "TARGET_PATH_CONFLICT",
            Self::InvalidSelection => "INVALID_SELECTION",
            Self::TargetChanged => "TARGET_CHANGED",
            Self::NoManagedEntries => "NO_MANAGED_ENTRIES",
            Self::EmptyConfirmationRequired => "EMPTY_CONFIRMATION_REQUIRED",
            Self::OwnershipRepairConfirmationRequired => "OWNERSHIP_REPAIR_CONFIRMATION_REQUIRED",
            Self::PreviewExpired => "PREVIEW_EXPIRED",
            Self::ConfigLocked => "CONFIG_LOCKED",
            Self::ConfigDirectoryMissing => "CONFIG_DIRECTORY_MISSING",
            Self::ConfigChanged => "CONFIG_CHANGED",
            Self::InvalidConfig => "INVALID_CONFIG",
            Self::ConfigPermissionDenied => "CONFIG_PERMISSION_DENIED",
            Self::ConfigIo => "CONFIG_IO_ERROR",
            Self::EmptyProjection => "EMPTY_PROJECTION",
            Self::TargetUpdateFailed => "TARGET_UPDATE_FAILED",
            Self::ReceiptSaveFailed => "RECEIPT_SAVE_FAILED",
            Self::StateDefinitionsFailed => "STATE_DEFINITIONS_FAILED",
            Self::StateVersionsFailed => "STATE_VERSIONS_FAILED",
        }
    }

    pub fn status(&self) -> u16 {
        match self {
            Self::NotFound => 404,
            Self::DefinitionConflict | Self::ConfigConflict | Self::ConfigConflictDetails(_) | Self::DiscoveryEndpointChanged | Self::CredentialsMissing
            | Self::ConfigPathUnsafe | Self::TargetPathConflict | Self::InvalidSelection | Self::TargetChanged
            | Self::NoManagedEntries | Self::EmptyConfirmationRequired | Self::PreviewExpired | Self::ConfigLocked
            | Self::ConfigChanged | Self::OwnershipRepairConfirmationRequired => 409,
            Self::InvalidInput | Self::InvalidPort | Self::RealPathRequired | Self::DemoPathOverride | Self::UnsupportedDatabaseFormat
            | Self::ConfigDirectoryMissing | Self::InvalidConfig | Self::EmptyProjection => 400,
            Self::CredentialStoreUnavailable | Self::DiscoveryRedirect | Self::DiscoveryAuthFailed | Self::DiscoveryListUnavailable
            | Self::DiscoveryFailed | Self::InvalidModelList | Self::ConfigPermissionDenied | Self::TargetUpdateFailed => 503,
            Self::ConfigIo | Self::ReceiptSaveFailed | Self::OperationFailed
            | Self::StateDefinitionsFailed | Self::StateVersionsFailed | Self::DatabaseReadFailed => 500,
        }
    }

    /// 转公开错误：只保留稳定 code + 通用文案，details 由调用方按白名单构造
    pub fn public(&self) -> PublicError {
        let details = match self {
            Self::ConfigConflictDetails(value) => Some(value.clone()),
            _ => None,
        };
        PublicError {
            code: self.code().into(),
            message: self.to_string(),
            details,
        }
    }
}

pub type AppResult<T> = Result<T, AppError>;
