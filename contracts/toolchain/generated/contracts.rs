// Generated from contracts/v1 by generate.mjs.

// Zero-sized literal type. Its wire value is fixed by the type parameter.
#[derive(Debug)]
pub struct ConstBool<const VALUE: bool>;

impl<const VALUE: bool> serde::Serialize for ConstBool<VALUE> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_bool(VALUE)
    }
}

impl<'de, const VALUE: bool> serde::Deserialize<'de> for ConstBool<VALUE> {
    fn deserialize<D: serde::Deserializer<'de>>(reader: D) -> Result<Self, D::Error> {
        if <bool as serde::Deserialize>::deserialize(reader)? == VALUE {
            Ok(Self)
        } else {
            Err(serde::de::Error::custom("unexpected boolean literal"))
        }
    }
}

// Keep omitted fields distinct from present values, including JSON null.
fn deserialize_present<'de, D, T>(reader: D) -> Result<Option<T>, D::Error>
where D: serde::Deserializer<'de>, T: serde::Deserialize<'de> {
    T::deserialize(reader).map(Some)
}

pub type Id = String;

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OperationGetRequest {
    #[serde(rename = "operationId")]
    pub r#operation_id: Id,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OperationGetResponseCase1 {
    #[serde(rename = "ok")]
    pub r#ok: ConstBool<true>,
    #[serde(rename = "data")]
    pub r#data: (),
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub enum OperationStatus {
    #[serde(rename = "queued")]
    Queued,
    #[serde(rename = "running")]
    Running,
    #[serde(rename = "cancelling")]
    Cancelling,
    #[serde(rename = "succeeded")]
    Succeeded,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "cancelled")]
    Cancelled,
    #[serde(rename = "needs_reconciliation")]
    NeedsReconciliation,
}

pub type Revision = u64;

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OperationView {
    #[serde(rename = "id")]
    pub r#id: Id,
    #[serde(rename = "status")]
    pub r#status: OperationStatus,
    #[serde(rename = "revision")]
    pub r#revision: Revision,
    #[serde(rename = "sequence")]
    pub r#sequence: u64,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OperationGetResponseCase2 {
    #[serde(rename = "ok")]
    pub r#ok: ConstBool<true>,
    #[serde(rename = "data")]
    pub r#data: OperationView,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub enum AppErrorCode {
    #[serde(rename = "SOURCE_NOT_FOUND")]
    SourceNotFound,
    #[serde(rename = "DRIVER_UNSUPPORTED")]
    DriverUnsupported,
    #[serde(rename = "CREDENTIAL_INVALID")]
    CredentialInvalid,
    #[serde(rename = "CREDENTIAL_DISABLED")]
    CredentialDisabled,
    #[serde(rename = "MODEL_ACCESS_UNKNOWN")]
    ModelAccessUnknown,
    #[serde(rename = "MODEL_NOT_ACCESSIBLE")]
    ModelNotAccessible,
    #[serde(rename = "ROUTE_NOT_READY")]
    RouteNotReady,
    #[serde(rename = "PROTOCOL_CAPABILITY_UNSUPPORTED")]
    ProtocolCapabilityUnsupported,
    #[serde(rename = "GATEWAY_AUTH_FAILED")]
    GatewayAuthFailed,
    #[serde(rename = "TARGET_AMBIGUOUS")]
    TargetAmbiguous,
    #[serde(rename = "TARGET_CHANGED_SINCE_PREVIEW")]
    TargetChangedSincePreview,
    #[serde(rename = "BACKUP_FAILED")]
    BackupFailed,
    #[serde(rename = "ATOMIC_WRITE_FAILED")]
    AtomicWriteFailed,
    #[serde(rename = "RESTORE_FAILED")]
    RestoreFailed,
    #[serde(rename = "OPERATION_CANCELLED")]
    OperationCancelled,
    #[serde(rename = "MODEL_BINDING_MISMATCH")]
    ModelBindingMismatch,
    #[serde(rename = "PUBLIC_MODEL_ID_CONFLICT")]
    PublicModelIdConflict,
    #[serde(rename = "MODEL_ACCESS_EVIDENCE_STALE")]
    ModelAccessEvidenceStale,
    #[serde(rename = "FIRST_USE_AUTH_REQUIRED")]
    FirstUseAuthRequired,
    #[serde(rename = "FIRST_USE_AUTH_EXPIRED")]
    FirstUseAuthExpired,
    #[serde(rename = "FIRST_USE_AUTH_CONSUMED")]
    FirstUseAuthConsumed,
    #[serde(rename = "SYNC_NEEDS_RECONCILIATION")]
    SyncNeedsReconciliation,
    #[serde(rename = "CREDENTIAL_DATA_UNAVAILABLE")]
    CredentialDataUnavailable,
    #[serde(rename = "REVISION_CONFLICT")]
    RevisionConflict,
    #[serde(rename = "OPERATION_NOT_FOUND")]
    OperationNotFound,
    #[serde(rename = "OPERATION_ALREADY_EXISTS")]
    OperationAlreadyExists,
    #[serde(rename = "OPERATION_DATA_CORRUPT")]
    OperationDataCorrupt,
    #[serde(rename = "OPERATION_STORE_UNAVAILABLE")]
    OperationStoreUnavailable,
    #[serde(rename = "OPERATION_INVALID_TRANSITION")]
    OperationInvalidTransition,
    #[serde(rename = "OPERATION_REVISION_EXHAUSTED")]
    OperationRevisionExhausted,
    #[serde(rename = "OPERATION_ID_INVALID")]
    OperationIdInvalid,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AppErrorSubject {
    #[serde(rename = "type")]
    pub r#type: String,
    #[serde(rename = "id")]
    pub r#id: Id,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub enum RevisionConflictDetailsKind {
    #[serde(rename = "revision_conflict")]
    Value,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RevisionConflictDetails {
    #[serde(rename = "kind")]
    pub r#kind: RevisionConflictDetailsKind,
    #[serde(rename = "currentRevision")]
    pub r#current_revision: Revision,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub enum ValidationDetailsKind {
    #[serde(rename = "validation")]
    Value,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ValidationDetailsFieldErrorsItem {
    #[serde(rename = "field")]
    pub r#field: String,
    #[serde(rename = "code")]
    pub r#code: String,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ValidationDetails {
    #[serde(rename = "kind")]
    pub r#kind: ValidationDetailsKind,
    #[serde(rename = "fieldErrors")]
    pub r#field_errors: Vec<ValidationDetailsFieldErrorsItem>,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub enum ImpactDetailsKind {
    #[serde(rename = "impact")]
    Value,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ImpactDetails {
    #[serde(rename = "kind")]
    pub r#kind: ImpactDetailsKind,
    #[serde(rename = "affectedRouteIds")]
    pub r#affected_route_ids: Vec<Id>,
    #[serde(rename = "affectedTargetIds")]
    pub r#affected_target_ids: Vec<Id>,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub enum CorrelationDetailsKind {
    #[serde(rename = "correlation")]
    Value,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CorrelationDetails {
    #[serde(rename = "kind")]
    pub r#kind: CorrelationDetailsKind,
    #[serde(rename = "referenceId")]
    pub r#reference_id: Id,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(untagged)]
pub enum AppErrorDetails {
    Case1(RevisionConflictDetails),
    Case2(ValidationDetails),
    Case3(ImpactDetails),
    Case4(CorrelationDetails),
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AppError {
    #[serde(rename = "code")]
    pub r#code: AppErrorCode,
    #[serde(rename = "message")]
    pub r#message: String,
    #[serde(rename = "retryable")]
    pub r#retryable: bool,
    #[serde(rename = "subject", default, deserialize_with = "deserialize_present", skip_serializing_if = "Option::is_none")]
    pub r#subject: Option<AppErrorSubject>,
    #[serde(rename = "details", default, deserialize_with = "deserialize_present", skip_serializing_if = "Option::is_none")]
    pub r#details: Option<AppErrorDetails>,
    #[serde(rename = "correlationId", default, deserialize_with = "deserialize_present", skip_serializing_if = "Option::is_none")]
    pub r#correlation_id: Option<Id>,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OperationGetResponseCase3 {
    #[serde(rename = "ok")]
    pub r#ok: ConstBool<false>,
    #[serde(rename = "error")]
    pub r#error: AppError,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(untagged)]
pub enum OperationGetResponse {
    Case1(OperationGetResponseCase1),
    Case2(OperationGetResponseCase2),
    Case3(OperationGetResponseCase3),
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OperationCancelRequest {
    #[serde(rename = "operationId")]
    pub r#operation_id: Id,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub enum CancelDisposition {
    #[serde(rename = "cancelled_immediately")]
    CancelledImmediately,
    #[serde(rename = "cancellation_requested")]
    CancellationRequested,
    #[serde(rename = "already_cancelling")]
    AlreadyCancelling,
    #[serde(rename = "already_terminal")]
    AlreadyTerminal,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CancelOperationResult {
    #[serde(rename = "operationId")]
    pub r#operation_id: Id,
    #[serde(rename = "disposition")]
    pub r#disposition: CancelDisposition,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OperationCancelResponseCase1 {
    #[serde(rename = "ok")]
    pub r#ok: ConstBool<true>,
    #[serde(rename = "data")]
    pub r#data: CancelOperationResult,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OperationCancelResponseCase2 {
    #[serde(rename = "ok")]
    pub r#ok: ConstBool<false>,
    #[serde(rename = "error")]
    pub r#error: AppError,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(untagged)]
pub enum OperationCancelResponse {
    Case1(OperationCancelResponseCase1),
    Case2(OperationCancelResponseCase2),
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub enum DiffChangeKind {
    #[serde(rename = "add")]
    Add,
    #[serde(rename = "remove")]
    Remove,
    #[serde(rename = "change")]
    Change,
}

pub type SafeJsonValue = serde_json::Value;

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DiffChange {
    #[serde(rename = "path")]
    pub r#path: String,
    #[serde(rename = "kind")]
    pub r#kind: DiffChangeKind,
    #[serde(rename = "before", default, deserialize_with = "deserialize_present", skip_serializing_if = "Option::is_none")]
    pub r#before: Option<SafeJsonValue>,
    #[serde(rename = "after", default, deserialize_with = "deserialize_present", skip_serializing_if = "Option::is_none")]
    pub r#after: Option<SafeJsonValue>,
}

pub type IsoDateTime = String;

#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub enum PreviewRiskSeverity {
    #[serde(rename = "info")]
    Info,
    #[serde(rename = "warning")]
    Warning,
    #[serde(rename = "blocking")]
    Blocking,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PreviewRisk {
    #[serde(rename = "code")]
    pub r#code: String,
    #[serde(rename = "severity")]
    pub r#severity: PreviewRiskSeverity,
    #[serde(rename = "message")]
    pub r#message: String,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DiffPreviewBackupPlan {
    #[serde(rename = "required")]
    pub r#required: bool,
    #[serde(rename = "locationDisplay")]
    pub r#location_display: String,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DiffPreview {
    #[serde(rename = "previewId")]
    pub r#preview_id: Id,
    #[serde(rename = "targetId")]
    pub r#target_id: Id,
    #[serde(rename = "targetPathDisplay")]
    pub r#target_path_display: String,
    #[serde(rename = "originalFingerprint", default, deserialize_with = "deserialize_present", skip_serializing_if = "Option::is_none")]
    pub r#original_fingerprint: Option<Option<String>>,
    #[serde(rename = "generatedFingerprint")]
    pub r#generated_fingerprint: String,
    #[serde(rename = "expiresAt")]
    pub r#expires_at: IsoDateTime,
    #[serde(rename = "changes")]
    pub r#changes: Vec<DiffChange>,
    #[serde(rename = "risks")]
    pub r#risks: Vec<PreviewRisk>,
    #[serde(rename = "backupPlan")]
    pub r#backup_plan: DiffPreviewBackupPlan,
}
