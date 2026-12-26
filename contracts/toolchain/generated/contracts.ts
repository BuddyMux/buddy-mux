// Generated from contracts/v1 by generate.mjs.

export type Id = string;

export interface OperationGetRequest {
  operationId: Id;
}

export interface OperationGetResponseCase1 {
  ok: true;
  data: null;
}

export type OperationStatus = "queued" | "running" | "cancelling" | "succeeded" | "failed" | "cancelled" | "needs_reconciliation";

export type Revision = number;

export interface OperationView {
  id: Id;
  status: OperationStatus;
  revision: Revision;
  sequence: number;
}

export interface OperationGetResponseCase2 {
  ok: true;
  data: OperationView;
}

export type AppErrorCode = "SOURCE_NOT_FOUND" | "DRIVER_UNSUPPORTED" | "CREDENTIAL_INVALID" | "CREDENTIAL_DISABLED" | "MODEL_ACCESS_UNKNOWN" | "MODEL_NOT_ACCESSIBLE" | "ROUTE_NOT_READY" | "PROTOCOL_CAPABILITY_UNSUPPORTED" | "GATEWAY_AUTH_FAILED" | "TARGET_AMBIGUOUS" | "TARGET_CHANGED_SINCE_PREVIEW" | "BACKUP_FAILED" | "ATOMIC_WRITE_FAILED" | "RESTORE_FAILED" | "OPERATION_CANCELLED" | "MODEL_BINDING_MISMATCH" | "PUBLIC_MODEL_ID_CONFLICT" | "MODEL_ACCESS_EVIDENCE_STALE" | "FIRST_USE_AUTH_REQUIRED" | "FIRST_USE_AUTH_EXPIRED" | "FIRST_USE_AUTH_CONSUMED" | "SYNC_NEEDS_RECONCILIATION" | "CREDENTIAL_DATA_UNAVAILABLE" | "REVISION_CONFLICT" | "OPERATION_NOT_FOUND" | "OPERATION_ALREADY_EXISTS" | "OPERATION_DATA_CORRUPT" | "OPERATION_STORE_UNAVAILABLE" | "OPERATION_INVALID_TRANSITION" | "OPERATION_REVISION_EXHAUSTED" | "OPERATION_ID_INVALID";

export interface AppErrorSubject {
  type: string;
  id: Id;
}

export interface RevisionConflictDetails {
  kind: "revision_conflict";
  currentRevision: Revision;
}

export interface ValidationDetailsFieldErrorsItem {
  field: string;
  code: string;
}

export interface ValidationDetails {
  kind: "validation";
  fieldErrors: Array<ValidationDetailsFieldErrorsItem>;
}

export interface ImpactDetails {
  kind: "impact";
  affectedRouteIds: Array<Id>;
  affectedTargetIds: Array<Id>;
}

export interface CorrelationDetails {
  kind: "correlation";
  referenceId: Id;
}

export type AppErrorDetails = RevisionConflictDetails | ValidationDetails | ImpactDetails | CorrelationDetails;

export interface AppError {
  code: AppErrorCode;
  message: string;
  retryable: boolean;
  subject?: AppErrorSubject;
  details?: AppErrorDetails;
  correlationId?: Id;
}

export interface OperationGetResponseCase3 {
  ok: false;
  error: AppError;
}

export type OperationGetResponse = OperationGetResponseCase1 | OperationGetResponseCase2 | OperationGetResponseCase3;

export interface OperationCancelRequest {
  operationId: Id;
}

export type CancelDisposition = "cancelled_immediately" | "cancellation_requested" | "already_cancelling" | "already_terminal";

export interface CancelOperationResult {
  operationId: Id;
  disposition: CancelDisposition;
}

export interface OperationCancelResponseCase1 {
  ok: true;
  data: CancelOperationResult;
}

export interface OperationCancelResponseCase2 {
  ok: false;
  error: AppError;
}

export type OperationCancelResponse = OperationCancelResponseCase1 | OperationCancelResponseCase2;

export type SafeJsonValue = null | boolean | number | string | SafeJsonValue[] | { [key: string]: SafeJsonValue };

export interface DiffChange {
  path: string;
  kind: "add" | "remove" | "change";
  before?: SafeJsonValue;
  after?: SafeJsonValue;
}

export type IsoDateTime = string;

export interface PreviewRisk {
  code: string;
  severity: "info" | "warning" | "blocking";
  message: string;
}

export interface DiffPreviewBackupPlan {
  required: boolean;
  locationDisplay: string;
}

export interface DiffPreview {
  previewId: Id;
  targetId: Id;
  targetPathDisplay: string;
  originalFingerprint?: string | null;
  generatedFingerprint: string;
  expiresAt: IsoDateTime;
  changes: Array<DiffChange>;
  risks: Array<PreviewRisk>;
  backupPlan: DiffPreviewBackupPlan;
}
