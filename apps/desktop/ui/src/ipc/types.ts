export type OperationStatus =
  | "queued"
  | "running"
  | "cancelling"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "needs_reconciliation";

export interface OperationView {
  id: string;
  status: OperationStatus;
  revision: number;
  sequence: number;
}

export type CancelDisposition =
  | "cancelled_immediately"
  | "cancellation_requested"
  | "already_cancelling"
  | "already_terminal";

export interface CancelOperationResult {
  operationId: string;
  disposition: CancelDisposition;
}

export type AppErrorCode =
  | "SOURCE_NOT_FOUND"
  | "DRIVER_UNSUPPORTED"
  | "CREDENTIAL_INVALID"
  | "CREDENTIAL_DISABLED"
  | "MODEL_ACCESS_UNKNOWN"
  | "MODEL_NOT_ACCESSIBLE"
  | "ROUTE_NOT_READY"
  | "PROTOCOL_CAPABILITY_UNSUPPORTED"
  | "GATEWAY_AUTH_FAILED"
  | "TARGET_AMBIGUOUS"
  | "TARGET_CHANGED_SINCE_PREVIEW"
  | "BACKUP_FAILED"
  | "ATOMIC_WRITE_FAILED"
  | "RESTORE_FAILED"
  | "OPERATION_CANCELLED"
  | "MODEL_BINDING_MISMATCH"
  | "PUBLIC_MODEL_ID_CONFLICT"
  | "MODEL_ACCESS_EVIDENCE_STALE"
  | "FIRST_USE_AUTH_REQUIRED"
  | "FIRST_USE_AUTH_EXPIRED"
  | "FIRST_USE_AUTH_CONSUMED"
  | "SYNC_NEEDS_RECONCILIATION"
  | "CREDENTIAL_DATA_UNAVAILABLE"
  | "REVISION_CONFLICT"
  | "OPERATION_NOT_FOUND"
  | "OPERATION_ALREADY_EXISTS"
  | "OPERATION_DATA_CORRUPT"
  | "OPERATION_STORE_UNAVAILABLE"
  | "OPERATION_INVALID_TRANSITION"
  | "OPERATION_REVISION_EXHAUSTED"
  | "OPERATION_ID_INVALID";

export type AppErrorDetails =
  | { kind: "revision_conflict"; currentRevision: number }
  | { kind: "validation"; fieldErrors: Array<{ field: string; code: string }> }
  | { kind: "impact"; affectedRouteIds: string[]; affectedTargetIds: string[] }
  | { kind: "correlation"; referenceId: string };

export interface AppError {
  code: AppErrorCode;
  message: string;
  retryable: boolean;
  subject?: { type: string; id: string };
  details?: AppErrorDetails;
  correlationId?: string;
}

export type Result<T> =
  | { ok: true; data: T }
  | { ok: false; error: AppError };

export type OperationGetResponse = Result<OperationView | null>;
export type OperationCancelResponse = Result<CancelOperationResult>;
