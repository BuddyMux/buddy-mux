use buddymux_runtime::{
    CancelDisposition, DomainError, EntityId, EventDraft, OperationServiceError, OperationStatus,
    OperationStoreError, RuntimeAssembly,
};
use serde::{Deserialize, Serialize};
use time::OffsetDateTime;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OperationGetRequest {
    pub operation_id: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OperationCancelRequest {
    pub operation_id: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OperationView {
    pub id: String,
    pub status: OperationWireStatus,
    pub revision: u64,
    pub sequence: u64,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum OperationWireStatus {
    Queued,
    Running,
    Cancelling,
    Succeeded,
    Failed,
    Cancelled,
    NeedsReconciliation,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CancelDispositionWire {
    CancelledImmediately,
    CancellationRequested,
    AlreadyCancelling,
    AlreadyTerminal,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CancelOperationResult {
    pub operation_id: String,
    pub disposition: CancelDispositionWire,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(untagged)]
pub enum OperationResponse<T> {
    Success { ok: bool, data: T },
    Error { ok: bool, error: AppError },
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: AppErrorCode,
    pub message: &'static str,
    pub retryable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subject: Option<AppErrorSubject>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<RevisionConflictDetails>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct AppErrorSubject {
    #[serde(rename = "type")]
    pub subject_type: &'static str,
    pub id: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct RevisionConflictDetails {
    pub kind: &'static str,
    #[serde(rename = "currentRevision")]
    pub current_revision: u64,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum AppErrorCode {
    OperationNotFound,
    OperationAlreadyExists,
    OperationDataCorrupt,
    OperationStoreUnavailable,
    RevisionConflict,
    OperationInvalidTransition,
    OperationRevisionExhausted,
    OperationIdInvalid,
}

fn error_response<T>(error: AppError) -> OperationResponse<T> {
    OperationResponse::Error { ok: false, error }
}

fn operation_error(error: OperationServiceError, operation_id: &str) -> AppError {
    let subject = Some(AppErrorSubject {
        subject_type: "Operation",
        id: operation_id.to_owned(),
    });
    let (code, message, retryable, details) = match error {
        OperationServiceError::Store(OperationStoreError::NotFound) => (
            AppErrorCode::OperationNotFound,
            "Operation 不存在或已被删除。",
            false,
            None,
        ),
        OperationServiceError::Store(OperationStoreError::AlreadyExists) => (
            AppErrorCode::OperationAlreadyExists,
            "Operation ID 已存在，无法重复创建。",
            false,
            None,
        ),
        OperationServiceError::Store(OperationStoreError::CorruptRecord) => (
            AppErrorCode::OperationDataCorrupt,
            "Operation 数据不可读，需要修复本地存储。",
            false,
            None,
        ),
        OperationServiceError::Store(OperationStoreError::Persistence(_)) => (
            AppErrorCode::OperationStoreUnavailable,
            "Operation 存储暂时不可用，请稍后重试。",
            true,
            None,
        ),
        OperationServiceError::Store(OperationStoreError::RevisionConflict { current })
        | OperationServiceError::RevisionConflict { current } => (
            AppErrorCode::RevisionConflict,
            "Operation 已发生变化，请重新读取后再试。",
            true,
            Some(RevisionConflictDetails {
                kind: "revision_conflict",
                current_revision: current.get(),
            }),
        ),
        OperationServiceError::Domain(DomainError::InvalidOperationTransition { .. }) => (
            AppErrorCode::OperationInvalidTransition,
            "Operation 当前状态不允许此操作。",
            false,
            None,
        ),
        OperationServiceError::Domain(DomainError::RevisionOverflow) => (
            AppErrorCode::OperationRevisionExhausted,
            "Operation 修订号无法继续递增，需要修复本地数据。",
            false,
            None,
        ),
        OperationServiceError::Domain(DomainError::EmptyIdentifier) => (
            AppErrorCode::OperationIdInvalid,
            "Operation ID 无效。",
            false,
            None,
        ),
        OperationServiceError::Domain(DomainError::ZeroRevision) => (
            AppErrorCode::OperationDataCorrupt,
            "Operation 数据不可读，需要修复本地存储。",
            false,
            None,
        ),
    };
    AppError {
        code,
        message,
        retryable,
        subject,
        details,
    }
}

fn operation_id(raw: String) -> Result<EntityId, AppError> {
    EntityId::new(raw).map_err(|_| AppError {
        code: AppErrorCode::OperationIdInvalid,
        message: "Operation ID 无效。",
        retryable: false,
        subject: None,
        details: None,
    })
}

fn to_wire_status(status: OperationStatus) -> OperationWireStatus {
    match status {
        OperationStatus::Queued => OperationWireStatus::Queued,
        OperationStatus::Running => OperationWireStatus::Running,
        OperationStatus::Cancelling => OperationWireStatus::Cancelling,
        OperationStatus::Succeeded => OperationWireStatus::Succeeded,
        OperationStatus::Failed => OperationWireStatus::Failed,
        OperationStatus::Cancelled => OperationWireStatus::Cancelled,
        OperationStatus::NeedsReconciliation => OperationWireStatus::NeedsReconciliation,
    }
}

fn to_wire_disposition(disposition: CancelDisposition) -> CancelDispositionWire {
    match disposition {
        CancelDisposition::CancelledImmediately => CancelDispositionWire::CancelledImmediately,
        CancelDisposition::CancellationRequested => CancelDispositionWire::CancellationRequested,
        CancelDisposition::AlreadyCancelling => CancelDispositionWire::AlreadyCancelling,
        CancelDisposition::AlreadyTerminal => CancelDispositionWire::AlreadyTerminal,
    }
}

fn get_operation(
    runtime: &RuntimeAssembly,
    request: OperationGetRequest,
) -> OperationResponse<Option<OperationView>> {
    let id = match operation_id(request.operation_id) {
        Ok(id) => id,
        Err(error) => return error_response(error),
    };
    match runtime.operations().get(&id) {
        Ok(Some(stored)) => OperationResponse::Success {
            ok: true,
            data: Some(OperationView {
                id: stored.operation.id().as_str().to_owned(),
                status: to_wire_status(stored.operation.status()),
                revision: stored.operation.revision().get(),
                sequence: stored.last_sequence,
            }),
        },
        Ok(None) => OperationResponse::Success {
            ok: true,
            data: None,
        },
        Err(error) => error_response(operation_error(error, id.as_str())),
    }
}

fn cancel_operation(
    runtime: &RuntimeAssembly,
    request: OperationCancelRequest,
) -> OperationResponse<CancelOperationResult> {
    let id = match operation_id(request.operation_id) {
        Ok(id) => id,
        Err(error) => return error_response(error),
    };
    let event = EventDraft {
        event_id: uuid::Uuid::new_v4().to_string(),
        event_type: "operation.updated",
        occurred_at: OffsetDateTime::now_utc()
            .format(&time::format_description::well_known::Rfc3339)
            .expect("formatting the current UTC timestamp as RFC 3339 must succeed"),
    };
    match runtime.operations().request_cancel(&id, event) {
        Ok(disposition) => OperationResponse::Success {
            ok: true,
            data: CancelOperationResult {
                operation_id: id.as_str().to_owned(),
                disposition: to_wire_disposition(disposition),
            },
        },
        Err(error) => error_response(operation_error(error, id.as_str())),
    }
}

#[tauri::command(rename = "operations.get")]
pub fn operations_get(
    state: tauri::State<'_, RuntimeAssembly>,
    #[allow(non_snake_case)] operationId: String,
) -> OperationResponse<Option<OperationView>> {
    get_operation(
        &state,
        OperationGetRequest {
            operation_id: operationId,
        },
    )
}

#[tauri::command(rename = "operations.cancel")]
pub fn operations_cancel(
    state: tauri::State<'_, RuntimeAssembly>,
    #[allow(non_snake_case)] operationId: String,
) -> OperationResponse<CancelOperationResult> {
    cancel_operation(
        &state,
        OperationCancelRequest {
            operation_id: operationId,
        },
    )
}

#[cfg(test)]
mod tests {
    use super::{
        CancelDispositionWire, OperationCancelRequest, OperationGetRequest, OperationResponse,
        OperationView, OperationWireStatus, cancel_operation, get_operation, operation_id,
    };
    use buddymux_runtime::{
        EntityId, EventDraft, OperationAction, OperationServiceError, OperationStatus,
        OperationStoreError, Revision, RuntimeAssembly,
    };
    use serde_json::{Value, json};
    use std::{fs, path::PathBuf};
    use time::OffsetDateTime;

    struct TestRuntime {
        runtime: RuntimeAssembly,
        directory: PathBuf,
    }

    impl TestRuntime {
        fn new() -> Self {
            let directory =
                std::env::temp_dir().join(format!("buddymux-ipc-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&directory).expect("create test directory");
            let runtime = RuntimeAssembly::open(directory.join("operations.json"));
            Self { runtime, directory }
        }

        fn create(&self, id: &str) -> EntityId {
            let id = EntityId::new(id).expect("valid test operation ID");
            self.runtime
                .operations()
                .create(id.clone())
                .expect("create operation");
            id
        }
    }

    impl Drop for TestRuntime {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.directory);
        }
    }

    fn event() -> EventDraft {
        EventDraft {
            event_id: uuid::Uuid::new_v4().to_string(),
            event_type: "operation.updated",
            occurred_at: OffsetDateTime::now_utc()
                .format(&time::format_description::well_known::Rfc3339)
                .expect("format UTC timestamp"),
        }
    }

    fn response_json<T: serde::Serialize>(response: &OperationResponse<T>) -> Value {
        serde_json::to_value(response).expect("serialize IPC response")
    }

    #[test]
    fn get_returns_contract_view_and_null_for_unknown_ids() {
        let test = TestRuntime::new();
        let id = test.create("op-existing");
        let response = get_operation(
            &test.runtime,
            OperationGetRequest {
                operation_id: id.as_str().to_owned(),
            },
        );
        assert_eq!(
            response_json(&response),
            json!({
                "ok": true,
                "data": { "id": "op-existing", "status": "queued", "revision": 1, "sequence": 0 }
            })
        );

        let missing = get_operation(
            &test.runtime,
            OperationGetRequest {
                operation_id: "op-missing".to_owned(),
            },
        );
        assert_eq!(response_json(&missing), json!({ "ok": true, "data": null }));
    }

    #[test]
    fn get_serializes_status_revision_and_sequence_after_transition() {
        let test = TestRuntime::new();
        let id = test.create("op-running");
        test.runtime
            .operations()
            .start(&id, Revision::new(1).unwrap(), event())
            .unwrap();
        let response = get_operation(
            &test.runtime,
            OperationGetRequest {
                operation_id: id.as_str().to_owned(),
            },
        );
        assert_eq!(
            response_json(&response),
            json!({
                "ok": true,
                "data": { "id": "op-running", "status": "running", "revision": 2, "sequence": 1 }
            })
        );
    }

    #[test]
    fn get_maps_repository_read_and_corrupt_record_failures() {
        let directory = std::env::temp_dir().join(format!("buddymux-ipc-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&directory).unwrap();
        let blocked_path = directory.join("operations.json");
        fs::create_dir(&blocked_path).unwrap();
        let unavailable = RuntimeAssembly::open(blocked_path);
        let response = get_operation(
            &unavailable,
            OperationGetRequest {
                operation_id: "op-1".to_owned(),
            },
        );
        assert_eq!(
            response_json(&response)["error"]["code"],
            "OPERATION_STORE_UNAVAILABLE"
        );

        let corrupt_path = directory.join("corrupt.json");
        fs::write(&corrupt_path, "not-json").unwrap();
        let corrupt = RuntimeAssembly::open(corrupt_path);
        let response = get_operation(
            &corrupt,
            OperationGetRequest {
                operation_id: "op-1".to_owned(),
            },
        );
        assert_eq!(
            response_json(&response)["error"]["code"],
            "OPERATION_DATA_CORRUPT"
        );
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn cancel_maps_queued_running_repeated_cancelling_and_terminal_states() {
        let test = TestRuntime::new();
        let queued = test.create("op-queued");
        let queued_response = cancel_operation(
            &test.runtime,
            OperationCancelRequest {
                operation_id: queued.as_str().to_owned(),
            },
        );
        assert_eq!(
            response_json(&queued_response)["data"]["disposition"],
            "cancelled_immediately"
        );

        let running = test.create("op-running");
        test.runtime
            .operations()
            .start(&running, Revision::new(1).unwrap(), event())
            .unwrap();
        let running_response = cancel_operation(
            &test.runtime,
            OperationCancelRequest {
                operation_id: running.as_str().to_owned(),
            },
        );
        assert_eq!(
            response_json(&running_response)["data"]["disposition"],
            "cancellation_requested"
        );
        let repeated = cancel_operation(
            &test.runtime,
            OperationCancelRequest {
                operation_id: running.as_str().to_owned(),
            },
        );
        assert_eq!(
            response_json(&repeated)["data"]["disposition"],
            "already_cancelling"
        );

        let terminal = test.create("op-terminal");
        test.runtime
            .operations()
            .start(&terminal, Revision::new(1).unwrap(), event())
            .unwrap();
        test.runtime
            .operations()
            .complete_successfully(&terminal, Revision::new(2).unwrap(), event())
            .unwrap();
        let terminal_response = cancel_operation(
            &test.runtime,
            OperationCancelRequest {
                operation_id: terminal.as_str().to_owned(),
            },
        );
        assert_eq!(
            response_json(&terminal_response)["data"]["disposition"],
            "already_terminal"
        );
    }

    #[test]
    fn operation_error_mapping_is_stable_and_does_not_leak_storage_details() {
        let cases = [
            (
                OperationServiceError::Store(OperationStoreError::Persistence(
                    "/secret/path".to_owned(),
                )),
                "OPERATION_STORE_UNAVAILABLE",
            ),
            (
                OperationServiceError::Store(OperationStoreError::RevisionConflict {
                    current: Revision::new(4).unwrap(),
                }),
                "REVISION_CONFLICT",
            ),
            (
                OperationServiceError::Store(OperationStoreError::CorruptRecord),
                "OPERATION_DATA_CORRUPT",
            ),
            (
                OperationServiceError::Store(OperationStoreError::NotFound),
                "OPERATION_NOT_FOUND",
            ),
            (
                OperationServiceError::Store(OperationStoreError::AlreadyExists),
                "OPERATION_ALREADY_EXISTS",
            ),
        ];
        for (error, code) in cases {
            let response: OperationResponse<OperationView> =
                super::error_response(super::operation_error(error, "op-1"));
            let json = response_json(&response);
            assert_eq!(json["error"]["code"], code);
            assert!(!json.to_string().contains("/secret/path"));
        }
        let invalid = operation_id(String::new()).unwrap_err();
        assert_eq!(
            serde_json::to_value(invalid).unwrap()["code"],
            "OPERATION_ID_INVALID"
        );
    }

    #[test]
    fn cancel_error_mapping_covers_revision_conflict_and_invalid_transition() {
        let conflict = super::operation_error(
            OperationServiceError::RevisionConflict {
                current: Revision::new(7).unwrap(),
            },
            "op-1",
        );
        assert_eq!(
            serde_json::to_value(conflict).unwrap(),
            json!({
                "code": "REVISION_CONFLICT", "message": "Operation 已发生变化，请重新读取后再试。",
                "retryable": true, "subject": { "type": "Operation", "id": "op-1" },
                "details": { "kind": "revision_conflict", "currentRevision": 7 }
            })
        );
        let invalid = super::operation_error(
            OperationServiceError::Domain(
                buddymux_runtime::DomainError::InvalidOperationTransition {
                    status: OperationStatus::NeedsReconciliation,
                    action: OperationAction::RequestCancellation,
                },
            ),
            "op-1",
        );
        assert_eq!(
            serde_json::to_value(invalid).unwrap()["code"],
            "OPERATION_INVALID_TRANSITION"
        );
    }

    #[test]
    fn request_dtos_reject_unknown_fields_and_commands_serialize_wire_envelopes() {
        assert!(
            serde_json::from_value::<OperationGetRequest>(
                json!({ "operationId": "op-1", "extra": true })
            )
            .is_err()
        );
        assert!(
            serde_json::from_value::<OperationCancelRequest>(
                json!({ "operationId": "op-1", "extra": true })
            )
            .is_err()
        );
        let test = TestRuntime::new();
        let id = test.create("op-cmd");
        let get = get_operation(
            &test.runtime,
            OperationGetRequest {
                operation_id: id.as_str().to_owned(),
            },
        );
        assert_eq!(response_json(&get)["data"]["status"], "queued");
        let cancel = cancel_operation(
            &test.runtime,
            OperationCancelRequest {
                operation_id: id.as_str().to_owned(),
            },
        );
        assert_eq!(
            response_json(&cancel)["data"]["disposition"],
            "cancelled_immediately"
        );
        assert_eq!(
            serde_json::to_value(CancelDispositionWire::AlreadyTerminal).unwrap(),
            json!("already_terminal")
        );
        assert_eq!(
            serde_json::to_value(OperationWireStatus::NeedsReconciliation).unwrap(),
            json!("needs_reconciliation")
        );
        assert_eq!(response_json(&get)["ok"], true);
    }
}
