# V3 IPC DTO Contract Completeness

> Status: **Engineering field-level DTO contract reference — not a normative amendment, not production Rust/TypeScript DTO implementation, not JSON Schema generation.**
> Baseline checked: `main` at `d5192fd` (`docs(ipc): add command-level mutation matrix (#32)`); PR #31 (`62637d6`) and PR #32 (`d5192fd`) merged.
> Normative sources: [05-api-ipc-contracts.md](../blueprint/v3/05-api-ipc-contracts.md) (§§1–18), [ADR-009](../blueprint/v3/adr/ADR-009-ipc-operations-and-event-consistency.md), [ADR-012](../blueprint/v3/adr/ADR-012-model-capability-auto-enrichment.md), [04-domain-data-model.md](../blueprint/v3/04-domain-data-model.md), [06-sequences-state-machines.md](../blueprint/v3/06-sequences-state-machines.md), [IPC-CONTRACT-INVENTORY.md](IPC-CONTRACT-INVENTORY.md), [IPC-COMMAND-MUTATION-MATRIX.md](IPC-COMMAND-MUTATION-MATRIX.md) (PR #32), `contracts/v1/*.schema.json`.
> Purpose: define complete, unambiguous field-level Request / Response / Error contracts wherever normative sources already establish them, and mark every remaining gap explicitly Pending or Deferred so future Rust/TypeScript DTO work and schema generation do not invent semantics.

## 1. Scope and conventions

This document considers **all 76 canonical Desktop IPC commands named in Blueprint 05 §§4–9 and 13**, plus the migration alias `catalog.getCapabilityEvidence`. It aligns with the 76 command rows in [IPC-COMMAND-MUTATION-MATRIX.md](IPC-COMMAND-MUTATION-MATRIX.md) (authored at `62637d6`, merged via PR #32 at `d5192fd`). Gateway HTTP contracts (`GET /v1/models`, `POST /v1/chat/completions`, Blueprint 05 §17) are a separate contract set and are not Desktop IPC commands here. Legacy V2 DTOs are not a source of truth.

### 1.1 Field attribute vocabulary

Every field-level table uses the following vocabulary. Optional and Nullable are independent; no conventional JSON default is assumed.

| Attribute | Values and meaning |
|---|---|
| Presence | `Req` = listed in the schema `required` array or explicitly required by normative text. `Opt` = permitted to be omitted; normative sources do not supply a substitute value. |
| Nullable | `No` = explicit `null` is rejected. `Yes` = explicit `null` is accepted with the documented meaning. |
| Default | `None` unless a schema explicitly declares a `default` (no `contracts/v1` definition declares one). `None` means omission leaves the value absent, not a guessed initial value. |
| Omitted field | For `Req`: not permitted; validation rejects. For `Opt`: permitted with no default applied; for patch objects, Blueprint 05 §15 defines omission as "leave stored value unchanged". |
| Explicit `null` | Rejected for `Nullable = No` (unless a command explicitly declares nullability). For `Nullable = Yes`, only the documented null meaning applies. `null` is never equivalent to omission. |
| Empty value | `""`, `[]`, `{}` are permitted only where the type and schema constraints allow them. `Id` (`minLength: 1`), `Revision` (`minimum: 1`), numeric minimum-1 fields and closed enums reject empty strings/values. `[]` replaces a collection with an empty collection where permitted (Blueprint 05 §15); `{}` replaces an object only where the schema permits an empty object. |
| Unknown fields | `Rejected` where production `additionalProperties: false` applies; `Pending` where no schema or normative policy exists. Never silently ignored. |

### 1.2 DTO completeness states

| State | Meaning |
|---|---|
| **Complete** | Request, Response and Error field-level semantics (presence, nullability, defaults, omission/null/empty behavior, unknown-field policy and stable error mapping) are fully established by normative sources and existing `contracts/v1` schemas. |
| **Partial** | Some normative field definitions exist, but at least one required field-level dimension (for example per-code `AppErrorDetails`, `confirmation` shape, or unknown-field policy for a request object) remains Pending. |
| **Blocked** | Field-complete DTOs cannot be authored without resolving Pending/Deferred decisions; the command's signature or response names are recorded without inventing field attributes. |

Relationship to the PR #32 mutation matrix: matrix `Accepted` judges command-level mutation semantics, whereas this document judges field-level DTO completeness. Therefore a matrix `Accepted` row can be **Partial** here (for example because the per-code error detail allowlist is still Pending), and every matrix `Pending` row is **Blocked** here. No Pending or Deferred decision is promoted by this document.

## 2. Shared envelope, primitives and error contract

All definitions below are in `contracts/v1/common.schema.json` and `contracts/v1/operations.schema.json`. Unless stated otherwise, object definitions have `additionalProperties: false` (unknown fields rejected), no `default`, and no nullable fields.

### 2.1 Primitive and shared types

| Name | Type | Presence / Nullable | Default | Empty and special semantics | Source |
|---|---|---|---|---|---|
| `Id` | string, `minLength: 1` | Per field / `No` | `None` | `""` rejected; opaque identifier, no path/secret interpretation | B05 §2; `common.schema.json` |
| `IsoDateTime` | string, `format: date-time` | Per field / `No` | `None` | `""` rejected; diagnostic timestamps never define order (B05 §10) | B05 §2, §10; `common.schema.json` |
| `Revision` | integer, `minimum: 1` | Per field / `No` | `None` | `0` and negative rejected; positive aggregate revision | B05 §2, §9; `common.schema.json` |
| `OperationStatus` | enum `queued`, `running`, `cancelling`, `succeeded`, `failed`, `cancelled`, `needs_reconciliation` | Per field / `No` | `None` | Wire enum independent from Rust Domain enum; includes `cancelling` (C-01) | B05 §2, §9; ADR-009; C-01 |
| `OperationRef` | object `{ operationId: Id, status: OperationStatus }` | Per field / `No` | `None` | Both fields `Req`, `additionalProperties: false`; `operationId` is task identity, not an idempotency key | B05 §2, §14; `common.schema.json` |
| `CancelDisposition` | enum `cancelled_immediately`, `cancellation_requested`, `already_cancelling`, `already_terminal` | `Req` where used / `No` | `None` | Acknowledges cancellation request handling only; not a rollback or final-state promise (C-09) | B05 §9; C-09; `common.schema.json` |
| `CancelOperationResult` | object `{ operationId: Id, disposition: CancelDisposition }` | `Req` where used / `No` | `None` | Both fields `Req`, `additionalProperties: false` | B05 §9; `common.schema.json` |
| `SafeJsonValue` | recursive: null, boolean, number, string, array of `SafeJsonValue`, object of `SafeJsonValue` | Per field / `Yes` (null is one branch) | `None` | `""`, `[]`, `{}` permitted by schema; **object unknown keys permitted inside `SafeJsonValue` only**; runtime depth/size/property/array/string bounds are **Pending** (C-08), reject over-limit values, never silently truncate | B05 §2, §12, §18; C-08; `common.schema.json` |
| `EventEnvelopeBase` | object with `contractVersion: 'v1'`, `eventId: Id`, `occurredAt: IsoDateTime`, `subject: EventSubject`, `sequence: integer >= 1`, `eventType`, `payload: object`, optional `subjectRevision: Revision`, optional `operationId: Id` | Per event / `No` | `None` | All 7 base fields `Req`, `additionalProperties: false`; `subjectRevision` only for revisioned subjects; `operationId` correlation only. Event delivery/replay remains Pending (C-02) | B05 §10; ADR-009; C-02, C-10; `common.schema.json` |

### 2.2 `Result<T>` and `AppError`

| Field | Type | Presence | Nullable | Default | Omission / null / empty / unknown-field semantics | Source |
|---|---|---|---|---|---|---|
| `Result<T>` | `oneOf` success `{ ok: true, data: T }` or failure `{ ok: false, error: AppError }` | Response envelope | No | `None` | Both branches `additionalProperties: false`; `ok` is literal `true` or `false`; `data` may be `null` only where the command's `T` explicitly permits `null` (e.g. `operations.get`). IPC exceptions must map to this stable structure. | B05 §2; `common.schema.json` |
| `AppError.code` | `AppErrorCode` enum (31 codes, B05 §2/§11) | `Req` | No | `None` | Empty string rejected; no new code may be introduced without a normative contract change | B05 §2, §11; `common.schema.json` |
| `AppError.message` | string | `Req` | No | `None` | Safe, user-facing, localizable; must not contain secrets, raw headers, prompts/responses, private paths or Rust Debug text; `""` is not prohibited by schema but must not be used as a substitute for a safe message | B05 §2, §11; ADR-009; ADR-010 |
| `AppError.retryable` | boolean | `Req` | No | `None` | No default; must be classified per stable code | B05 §2, §11 |
| `AppError.subject` | `{ type: string minLength 1, id: Id }` | `Opt` | No | `None` | Omitted when no single subject applies; explicit `null` rejected; `additionalProperties: false` | B05 §2; `common.schema.json` |
| `AppError.details` | `AppErrorDetails` closed `oneOf` | `Opt` | No | `None` | Omitted when no details are allowed for the code; explicit `null` rejected; closed allowlist only, never arbitrary provider payload | B05 §2, §11; ADR-009; C-08 |
| `AppError.correlationId` | `Id` | `Opt` | No | `None` | Opaque reference, not a bearer credential; explicit `null` rejected | B05 §2; ADR-009; `common.schema.json` |

`AppErrorDetails` variants (all `additionalProperties: false`, all fields `Req`, non-nullable, `None` default, unknown fields rejected):

| `kind` literal | Fields | Permitted usage |
|---|---|---|
| `revision_conflict` | `currentRevision: Revision` | Revision conflict details (used by Operation error mapping, B05 §9) |
| `validation` | `fieldErrors: array of { field: string minLength 1, code: string minLength 1 }` | Stable validation failures; empty array permitted by schema |
| `impact` | `affectedRouteIds: Id[]`, `affectedTargetIds: Id[]` | Impact reports; empty arrays permitted by schema |
| `correlation` | `referenceId: Id` | Correlation reference |

Blueprint 05 §2 states each `AppErrorCode` maps to exactly one allowed detail shape (or no details). **Only the Operation error rows in B05 §9 currently have a checked code-to-details mapping** (`scripts/check-operation-error-contract.mjs`); the complete code-to-detail registry for non-Operation codes is **Pending** (C-08).

## 3. Shared mutation, query and error field semantics

### 3.1 Mutation fields (aligned with PR #32 matrix)

| Field | Type | Presence | Nullable | Default | Omission / null / empty / unknown-field semantics | Source |
|---|---|---|---|---|---|---|
| `expectedRevision` | `Revision` | Per matrix row (required for every update of an existing revisioned aggregate) | No | `None` | Omission for a revisioned aggregate update is not permitted (no optimistic concurrency check); explicit `null` rejected; `0` rejected. Matrix `Pending` rows have no defined aggregate revision field and must not invent one. | B05 §14; ADR-009; C-07 |
| `idempotencyKey` | `Id` (representation Pending) | `Conditional` or `Required` per matrix row; `N/A` for queries/Previews and `operations.cancel` | **Pending** until the exact request DTO is accepted | `None` | Scope, storage and retention are **Pending** globally (B05 §14, §18). Same key with semantically identical request returns original outcome; same key with different semantic request is rejected. `operationId` and Preview tokens are never idempotency keys. | B05 §14, §18; ADR-009 |
| `operationId` | `Id` | `Req` for Operation query/cancel; returned in `OperationRef` | No | `None` | Empty string rejected; task identity only, not an idempotency key | B05 §2, §9, §14 |
| `previewId` | `Id` where explicitly defined by a Preview DTO; otherwise exact request binding Pending | `Req` for Apply commands where named | No where typed as `Id`; otherwise Pending | `None` | Preview token captures bound revisions/fingerprints; Apply revalidates token, every bound revision and target fingerprint. Exact binding fields remain **Pending** where the matrix marks them Pending. | B05 §8, §14; ADR-008; 06 §7 |
| `confirmation` | Server-issued confirmation token (exact representation Pending) | `Req` for Apply commands where named | **Pending** until the token DTO is accepted | `None` | Explicit confirmation is required; token field nullability and wire representation must not be inferred. | B05 §8, §14; ADR-008; 06 §7 |

### 3.2 Patch, null, omitted and clear semantics (normative, B05 §15)

| Patch input | Meaning |
|---|---|
| Omitted field | Leave stored value unchanged; not permission to write a default. |
| Explicit `null` | Clear a nullable field only where that field is declared nullable; otherwise reject validation. Never equal to omission. |
| Explicit empty array | Replace the collection with an empty collection where the field permits it; not omission. |
| Explicit empty object | Replace the object with an empty object only where the field's schema permits it; not a recursive no-op. |
| Ordinary value | Replace the field after validation and revision checks. |
| Capability override patch (`catalog.updateCapabilityOverrides`) | Each named field is independently updated (ADR-012 §4 priority: user > Provider declaration > external base > unknown). Exact field-level patch DTO, allowed nullable fields and unknown-field handling are **Pending**; do not infer `Record<string, unknown>`. |
| Capability override clear (`catalog.clearCapabilityOverrides`) | `fields` explicitly removes listed user overrides only; does not clear Provider or external values. Empty `fields` is a no-op, not "clear all". Exact field list DTO and unknown-field handling are **Pending**. |

### 3.3 Pagination and cursor template (normative, B05 §16)

| Field | Type | Presence | Nullable | Default | Semantics |
|---|---|---|---|---|---|
| `pageSize` | integer (bounds Pending) | Contained in paginated list request objects; required/optional status Pending | **Pending** until request DTO defines null handling | `None` (server applies a bounded default and maximum **Pending** approval) | Page-number arithmetic is not used. |
| `cursor` | opaque string | Contained in paginated list request objects; first-page omission semantics Pending | **Pending** until request DTO defines null handling | `None` | Bound to complete filter, sort key and contract version; changing any invalidates the cursor. Encoding and expiry **Pending**. |
| `items` | array of the surface's view DTO | `Req` in paginated response | No | `None` | Deterministic ordering with unique ID tie-breaker. |
| `nextCursor` | opaque string or `null` | `Req` in paginated response | `Yes` | `None` | `null` means no further page; non-null is the next opaque cursor. |
| Ordering metadata | exact DTO Pending | `Req` in paginated response | No | `None` | Response returns the applied ordering metadata; concrete shape Pending. |

Invalid, expired or mismatched cursors return a stable validation error and must not silently restart from the first page. **Exact filter fields, pageSize bounds, cursor encoding/expiry, and the concrete error code and details for every paginated surface remain Pending** (B05 §16, §18).

### 3.4 Error categories and redaction

Supported stable error categories (B05 §2, §11): validation, revision conflict (`REVISION_CONFLICT`), authorization/credential (`CREDENTIAL_INVALID`, `CREDENTIAL_DISABLED`, `GATEWAY_AUTH_FAILED`, `FIRST_USE_AUTH_*`), missing resource (`SOURCE_NOT_FOUND`, `OPERATION_NOT_FOUND`), invalid state/conflict (`ROUTE_NOT_READY`, `PUBLIC_MODEL_ID_CONFLICT`, `MODEL_BINDING_MISMATCH`, `MODEL_ACCESS_EVIDENCE_STALE`, `TARGET_CHANGED_SINCE_PREVIEW`, `SYNC_NEEDS_RECONCILIATION`, `OPERATION_INVALID_TRANSITION`, `OPERATION_REVISION_EXHAUSTED`), capability/protocol (`DRIVER_UNSUPPORTED`, `PROTOCOL_CAPABILITY_UNSUPPORTED`, `MODEL_ACCESS_UNKNOWN`, `MODEL_NOT_ACCESSIBLE`, `CREDENTIAL_DATA_UNAVAILABLE`), target/file (`TARGET_AMBIGUOUS`, `BACKUP_FAILED`, `ATOMIC_WRITE_FAILED`, `RESTORE_FAILED`), and Operation store (`OPERATION_ALREADY_EXISTS`, `OPERATION_DATA_CORRUPT`, `OPERATION_STORE_UNAVAILABLE`, `OPERATION_ID_INVALID`). `OPERATION_CANCELLED` is a shared public code for operations whose failure contract models cancellation as an error; the current Operation API represents cancellation as `CancelDisposition` and does not emit it. Per-command applicability, retryability and `AppErrorDetails` kind for non-Operation codes remain **Pending** (C-08). Secrets, raw headers, full Prompt/Response, Rust Debug strings and unredacted paths must never appear in `AppError` (ADR-009, ADR-010).

## 4. Field-level definitions for schema-backed DTOs (`contracts/v1/queries.schema.json`)

All 21 definitions below are **schema Complete** at the field level. For every table in §4 unless an individual field says otherwise: unknown fields are **Rejected** (`additionalProperties: false`); `Default` is `None` (no schema declares `default`); `Omitted` is not permitted for `Req` and permitted with no default applied for `Opt`; explicit `null` is **Rejected** for `Nullable = No` and **Accepted** with the documented null meaning for `Nullable = Yes`. Empty-value rules are listed per field. These definitions describe wire DTO fields already present in `contracts/v1`; their assignment to specific commands is defined in §5, where applicable.

### 4.1 SourceSummary

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `id` | Id | Req | No | None | `""` rejected (minLength 1) |
| `name` | string | Req | No | None | `""` permitted by schema; no further meaning specified |
| `driverId` | string | Req | No | None | `""` permitted by schema; no further meaning specified |
| `baseUrlDisplay` | string | Req | No | None | `""` permitted by schema; no further meaning specified |
| `status` | enum: active, disabled, needs_attention | Req | No | None | `""` rejected; closed enum |
| `revision` | Revision | Req | No | None | `0` / negative rejected (minimum 1) |
| `credentialCount` | integer (>= 0) | Req | No | None | `""` rejected; numeric bounds per type |
| `modelCount` | integer (>= 0) | Req | No | None | `""` rejected; numeric bounds per type |
| `lastCheckedAt` | IsoDateTime | Opt | No | None | `""` rejected (date-time format) |

### 4.2 CredentialSummary

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `id` | Id | Req | No | None | `""` rejected (minLength 1) |
| `sourceId` | Id | Req | No | None | `""` rejected (minLength 1) |
| `displayName` | string | Req | No | None | `""` permitted by schema; no further meaning specified |
| `maskedHint` | string | Req | No | None | `""` permitted by schema; no further meaning specified |
| `authMode` | string | Req | No | None | `""` permitted by schema; no further meaning specified |
| `enabled` | boolean | Req | No | None | `""` / `[]` / `{}` rejected |
| `credentialRevision` | Revision | Req | No | None | `0` / negative rejected (minimum 1) |
| `authHealth` | enum: unknown, healthy, invalid, transient_error | Req | No | None | `""` rejected; closed enum |
| `discoveredModelCount` | integer (>= 0) | Req | No | None | `""` rejected; numeric bounds per type |
| `lastTestedAt` | IsoDateTime | Opt | No | None | `""` rejected (date-time format) |
| `lastDiscoveredAt` | IsoDateTime | Opt | No | None | `""` rejected (date-time format) |

### 4.3 CredentialAccessSummary

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `discoveredCredentials` | integer (>= 0) | Req | No | None | `""` rejected; numeric bounds per type |
| `verifiedCredentials` | integer (>= 0) | Req | No | None | `""` rejected; numeric bounds per type |
| `untestedCredentials` | integer (>= 0) | Req | No | None | `""` rejected; numeric bounds per type |
| `deniedCredentials` | integer (>= 0) | Req | No | None | `""` rejected; numeric bounds per type |

### 4.4 ProviderModelView

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `id` | Id | Req | No | None | `""` rejected (minLength 1) |
| `sourceId` | Id | Req | No | None | `""` rejected (minLength 1) |
| `upstreamModelId` | string | Req | No | None | `""` permitted by schema; no further meaning specified |
| `origin` | enum: discovered, manual | Req | No | None | `""` rejected; closed enum |
| `unifiedModelId` | Id | Opt | No | None | `""` rejected (minLength 1) |
| `accessSummary` | CredentialAccessSummary | Req | No | None | Per schema |

### 4.5 CredentialAccessView

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `credentialId` | Id | Req | No | None | `""` rejected (minLength 1) |
| `providerModelId` | Id | Req | No | None | `""` rejected (minLength 1) |
| `discoveryState` | enum: unknown, discovered, absent_from_latest_complete_run | Req | No | None | `""` rejected; closed enum |
| `invocationState` | enum: untested, succeeded, denied, transient_failure | Req | No | None | `""` rejected; closed enum |
| `evidenceFreshness` | enum: current, revalidation_suggested, invalidated_by_revision, revoked, disabled | Req | No | None | `""` rejected; closed enum |
| `evidenceCredentialRevision` | Revision | Req | No | None | `0` / negative rejected (minimum 1) |
| `evidenceSourceRevision` | Revision | Req | No | None | `0` / negative rejected (minimum 1) |
| `evidenceValidUntil` | IsoDateTime | Opt | No | None | `""` rejected (date-time format) |
| `lastCompleteDiscoveryAt` | IsoDateTime | Opt | No | None | `""` rejected (date-time format) |
| `lastEvidenceAt` | IsoDateTime | Opt | No | None | `""` rejected (date-time format) |
| `verificationMethod` | string | Opt | No | None | `""` permitted by schema; no further meaning specified |

### 4.6 ClientRouteAssignmentView

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `id` | Id | Req | No | None | `""` rejected (minLength 1) |
| `configTargetId` | Id | Req | No | None | `""` rejected (minLength 1) |
| `routePolicyId` | Id | Req | No | None | `""` rejected (minLength 1) |
| `publicModelId` | string | Req | No | None | `""` permitted by schema; no further meaning specified |
| `enabled` | boolean | Req | No | None | `""` / `[]` / `{}` rejected |
| `sortOrder` | integer | Req | No | None | `""` rejected; numeric bounds per type |
| `clientModelIdOverride` | string | Opt | No | None | `""` permitted by schema; no further meaning specified |
| `revision` | Revision | Req | No | None | `0` / negative rejected (minimum 1) |

### 4.7 CapabilityEvidenceView

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `providerModelId` | Id | Req | No | None | `""` rejected (minLength 1) |
| `modelName` | string | Req | No | None | `""` permitted by schema; no further meaning specified |
| `capabilities` | ModelCapabilitiesView | Req | No | None | Per schema |
| `profileUpdatedAt` | IsoDateTime | Opt | No | None | `""` rejected (date-time format) |

### 4.8 UnifiedModelView

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `id` | Id | Req | No | None | `""` rejected (minLength 1) |
| `displayName` | string | Req | No | None | `""` permitted by schema; no further meaning specified |
| `publicAliases` | array of string | Req | No | None | `[]` permitted by schema |
| `providerModelCount` | integer (>= 0) | Req | No | None | `""` rejected; numeric bounds per type |
| `usableCredentialCount` | integer (>= 0) | Req | No | None | `""` rejected; numeric bounds per type |
| `routeReadiness` | enum: ready, blocked, not_configured | Req | No | None | `""` rejected; closed enum |

### 4.9 RouteCandidateView

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `id` | Id | Req | No | None | `""` rejected (minLength 1) |
| `providerModelId` | Id | Req | No | None | `""` rejected (minLength 1) |
| `credentialId` | Id | Req | No | None | `""` rejected (minLength 1) |
| `sourceName` | string | Req | No | None | `""` permitted by schema; no further meaning specified |
| `credentialName` | string | Req | No | None | `""` permitted by schema; no further meaning specified |
| `upstreamModelId` | string | Req | No | None | `""` permitted by schema; no further meaning specified |
| `priority` | integer | Req | No | None | `""` rejected; numeric bounds per type |
| `enabled` | boolean | Req | No | None | `""` / `[]` / `{}` rejected |
| `role` | enum: primary, fallback | Req | No | None | `""` rejected; closed enum |
| `firstUsePolicy` | enum: deny, allow_unverified_once | Req | No | None | `""` rejected; closed enum |
| `access` | CredentialAccessView | Req | No | None | Per schema |
| `readinessReasons` | array of string | Req | No | None | `[]` permitted by schema |

### 4.10 RoutePolicyView

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `id` | Id | Req | No | None | `""` rejected (minLength 1) |
| `publicModelId` | string | Req | No | None | `""` permitted by schema; no further meaning specified |
| `unifiedModelId` | Id | Req | No | None | `""` rejected (minLength 1) |
| `strategy` | enum: primary_only, ordered_fallback | Req | No | None | `""` rejected; closed enum |
| `status` | enum: draft, ready, blocked, disabled | Req | No | None | `""` rejected; closed enum |
| `candidates` | array of RouteCandidateView | Req | No | None | `[]` permitted by schema |
| `revision` | Revision | Req | No | None | `0` / negative rejected (minimum 1) |
| `evidenceFreshnessNotice` | enum: current, revalidation_suggested | Opt | No | None | `""` rejected; closed enum |

### 4.11 ImpactPreview

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `previewId` | Id | Req | No | None | `""` rejected (minLength 1) |
| `affectedRouteIds` | array of Id | Req | No | None | `[]` permitted by schema |
| `affectedTargetIds` | array of Id | Req | No | None | `[]` permitted by schema |

### 4.12 DiffChange

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `path` | string | Req | No | None | `""` permitted by schema; no further meaning specified |
| `kind` | enum: add, remove, change | Req | No | None | `""` rejected; closed enum |
| `before` | SafeJsonValue | Opt | No | None | `""`, `[]`, `{}` permitted; numeric limits Pending (C-08) |
| `after` | SafeJsonValue | Opt | No | None | `""`, `[]`, `{}` permitted; numeric limits Pending (C-08) |

### 4.13 PreviewRisk

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `code` | string | Req | No | None | `""` permitted by schema; no further meaning specified |
| `severity` | enum: info, warning, blocking | Req | No | None | `""` rejected; closed enum |
| `message` | string | Req | No | None | `""` permitted by schema; no further meaning specified |

### 4.14 DiffPreview

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `previewId` | Id | Req | No | None | `""` rejected (minLength 1) |
| `targetId` | Id | Req | No | None | `""` rejected (minLength 1) |
| `targetPathDisplay` | string | Req | No | None | `""` permitted by schema; no further meaning specified |
| `originalFingerprint` | string or null | Opt | Yes | None | null permitted; exact absent-file representation vs `file_absent` Pending (06 §7.1) |
| `generatedFingerprint` | string | Req | No | None | `""` permitted by schema; no further meaning specified |
| `expiresAt` | IsoDateTime | Req | No | None | `""` rejected (date-time format) |
| `changes` | array of DiffChange | Req | No | None | `[]` permitted by schema |
| `risks` | array of PreviewRisk | Req | No | None | `[]` permitted by schema |
| `backupPlan` | object (required, locationDisplay) | Req | No | None | empty object permitted only where schema permits |

### 4.15 SyncReceipt

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `id` | Id | Req | No | None | `""` rejected (minLength 1) |
| `targetId` | Id | Req | No | None | `""` rejected (minLength 1) |
| `status` | enum: applied, failed, restored, needs_reconciliation | Req | No | None | `""` rejected; closed enum |
| `journalStage` | enum: intent_prepared, backup_verified, temp_written, replaced, post_write_verified, receipt_committed, needs_reconciliation | Req | No | None | `""` rejected; closed enum |
| `backupId` | Id | Opt | No | None | `""` rejected (minLength 1) |
| `beforeFingerprint` | string or null | Req | Yes | None | null permitted; exact absent-file representation vs `file_absent` Pending (06 §7.1) |
| `afterFingerprint` | string | Opt | No | None | `""` permitted by schema; no further meaning specified |
| `writtenAt` | IsoDateTime | Opt | No | None | `""` rejected (date-time format) |
| `verificationLevel` | enum: file_written, client_refresh_verified, runtime_verified, not_verified | Req | No | None | `""` rejected; closed enum |
| `warnings` | array of string | Req | No | None | `[]` permitted by schema |

### 4.16 RestorePreview

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `previewId` | Id | Req | No | None | `""` rejected (minLength 1) |
| `targetId` | Id | Req | No | None | `""` rejected (minLength 1) |
| `currentFingerprint` | string or null | Req | Yes | None | null permitted; exact absent-file semantics Pending; branch-specific empty rules apply |
| `backupFingerprint` | string | Req | No | None | `""` permitted by schema; no further meaning specified |
| `restoreWouldDeleteNewFile` | boolean | Req | No | None | `""` / `[]` / `{}` rejected |
| `risks` | array of PreviewRisk | Req | No | None | `[]` permitted by schema |
| `expiresAt` | IsoDateTime | Req | No | None | `""` rejected (date-time format) |

### 4.17 FirstUseAuthorizationRef

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `authorizationId` | Id | Req | No | None | `""` rejected (minLength 1) |
| `candidateId` | Id | Req | No | None | `""` rejected (minLength 1) |
| `routeRevision` | Revision | Req | No | None | `0` / negative rejected (minimum 1) |
| `sourceConnectionRevision` | Revision | Req | No | None | `0` / negative rejected (minimum 1) |
| `credentialRevision` | Revision | Req | No | None | `0` / negative rejected (minimum 1) |
| `expiresAt` | IsoDateTime | Req | No | None | `""` rejected (date-time format) |
| `status` | enum: authorized, consumed, expired, revoked | Req | No | None | `""` rejected; closed enum |

### 4.18 OperationView

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `id` | Id | Req | No | None | `""` rejected (minLength 1) |
| `status` | OperationStatus | Req | No | None | Per schema |
| `revision` | Revision | Req | No | None | `0` / negative rejected (minimum 1) |
| `sequence` | integer (>= 0) | Req | No | None | `""` rejected; numeric bounds per type |

### 4.19 CapabilityFieldView

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `value` | SafeJsonValue | Req | No | None | `""`, `[]`, `{}` permitted; numeric limits Pending (C-08) |
| `provenance` | enum: provider_declared, external_catalog, user_override, unknown | Req | No | None | `""` rejected; closed enum |
| `manuallyOverridden` | boolean | Req | No | None | `""` / `[]` / `{}` rejected |
| `observedAt` | IsoDateTime | Opt | No | None | `""` rejected (date-time format) |
| `sourceLabel` | string | Opt | No | None | `""` permitted by schema; no further meaning specified |
| `sourceReference` | string (HTTPS URI) | Opt | No | None | `""` permitted by schema; no further meaning specified |

### 4.20 ModelCapabilitiesView

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `modelKind` | object (value, provenance, manuallyOverridden, observedAt, sourceLabel, sourceReference) | Req | No | None | empty object permitted only where schema permits |
| `inputModalities` | object (value, provenance, manuallyOverridden, observedAt, sourceLabel, sourceReference) | Req | No | None | empty object permitted only where schema permits |
| `outputModalities` | object (value, provenance, manuallyOverridden, observedAt, sourceLabel, sourceReference) | Req | No | None | empty object permitted only where schema permits |
| `tasks` | object (value, provenance, manuallyOverridden, observedAt, sourceLabel, sourceReference) | Req | No | None | empty object permitted only where schema permits |
| `features` | object (value, provenance, manuallyOverridden, observedAt, sourceLabel, sourceReference) | Req | No | None | empty object permitted only where schema permits |
| `contextLength` | object (value, provenance, manuallyOverridden, observedAt, sourceLabel, sourceReference) | Opt | No | None | empty object permitted only where schema permits |
| `maxOutputTokens` | object (value, provenance, manuallyOverridden, observedAt, sourceLabel, sourceReference) | Opt | No | None | empty object permitted only where schema permits |

### 4.21 CapabilityEnrichmentSettingsView

| Field | Type | Presence | Nullable | Default | Empty / special semantics |
|---|---|---|---|---|---|
| `enabled` | boolean | Req | No | None | `""` / `[]` / `{}` rejected |
| `sourceOverrides` | array of object (sourceId, enabled) | Req | No | None | `[]` permitted by schema |
| `revision` | Revision | Req | No | None | `0` / negative rejected (minimum 1) |


## 5. Command-level Request / Response / Error field definitions

### 5.1 Field-level Complete: Operation commands

#### `operations.get` (Complete; schema + handler present)

| Direction | Field | Type | Presence | Nullable | Default | Omission / null / empty / unknown-field semantics | Source |
|---|---|---|---|---|---|---|---|
| Request | `operationId` | `Id` | `Req` | `No` | `None` | Omission rejected; `""` rejected; explicit `null` rejected; unknown fields rejected (`additionalProperties: false`) | B05 §9; `operations.schema.json` `OperationGetRequest` |
| Response | `data` | `OperationView` or `null` | `Req` branch | `Yes` (null branch) | `None` | Missing ID returns `ok: true, data: null`, not a transport error; `OperationView` has 4 `Req` non-nullable fields (`id`, `status`, `revision`, `sequence`) and `additionalProperties: false` | B05 §9; `operations.schema.json` `OperationGetResponse`; `queries.schema.json` `OperationView` |
| Error | `AppError` | Closed `Result` error branch | Conditional | `No` | `None` | `OPERATION_ID_INVALID` when raw IPC `operationId` fails `EntityId::new`; `OPERATION_NOT_FOUND` is intentionally **not** emitted by this query. Repository read failures map to `OPERATION_DATA_CORRUPT` or `OPERATION_STORE_UNAVAILABLE`. | B05 §9 error mapping table; ADR-009 |

#### `operations.cancel` (Complete; schema + handler present)

| Direction | Field | Type | Presence | Nullable | Default | Omission / null / empty / unknown-field semantics | Source |
|---|---|---|---|---|---|---|---|
| Request | `operationId` | `Id` | `Req` | `No` | `None` | Omission rejected; `""` rejected; explicit `null` rejected; unknown fields rejected (`additionalProperties: false`); `operationId` is not an idempotency key | B05 §9, §14; `operations.schema.json` `OperationCancelRequest` |
| Response | `data` | `CancelOperationResult` | `Req` on success | `No` | `None` | `{ operationId: Id, disposition: CancelDisposition }`, both `Req`, `additionalProperties: false`; disposition is request handling only, final state from Query/event | B05 §9; C-09; `common.schema.json` |
| Error | `AppError` | Closed `Result` error branch | Conditional | `No` | `None` | Mapped from the normative Operation error table below; no raw persistence content, paths or debug text | B05 §9 error mapping table |

Operation error mapping (normative and checked by `scripts/check-operation-error-contract.mjs`; applies to the current Operation service/store surface):

| Stable code | Retryable | Allowed details | Applies to `operations.get` / `operations.cancel` |
|---|---|---|---|
| `OPERATION_NOT_FOUND` | No | None | `cancel` where existence is required; not emitted by `get` |
| `OPERATION_ALREADY_EXISTS` | No | None | Duplicate-create failure, not reachable by `get`/`cancel` |
| `OPERATION_DATA_CORRUPT` | No | None | Both if persisted record is unreadable |
| `OPERATION_STORE_UNAVAILABLE` | Yes | None | Both on store read/write unavailability |
| `REVISION_CONFLICT` | Yes | `{ kind: 'revision_conflict', currentRevision }` | Cancellation transition on a stale revision |
| `OPERATION_INVALID_TRANSITION` | No | None | `cancel` on disallowed lifecycle transition |
| `OPERATION_REVISION_EXHAUSTED` | No | None | Cancellation transition when the revision cannot advance |
| `OPERATION_ID_INVALID` | No | None | `get` and `cancel` on invalid raw IPC `operationId` |

`OPERATION_CANCELLED` is excluded: the current Operation API represents cancellation as `CancelDisposition` and lifecycle state, not an error code. `DomainError::EmptyIdentifier` maps to `OPERATION_ID_INVALID` only at raw IPC `operationId` validation.

### 5.2 Matrix-Accepted commands with Partial field-level DTOs

These three commands have complete command-level mutation semantics in PR #32, but their field-level DTOs remain **Partial** because per-code `AppErrorDetails` allowlists or confirmation-token representation are still Pending.

#### `routing.authorizeFirstUse` (Partial)

| Direction | Field | Type | Presence | Nullable | Default | Omission / null / empty / unknown-field semantics | Source |
|---|---|---|---|---|---|---|---|
| Request | `candidateId` | `Id` (named in §6/§13.1; request schema Pending) | `Req` (normative argument) | `No` | `None` | Empty rejected; explicit `null` rejected; request object unknown-field policy Pending | B05 §6, §13.1 |
| Request | `feeConsent` | object `{ confirmed: true, noticeVersion }` | `Req` | `No` | `None` | `feeConsent.confirmed === true` required; `noticeVersion` exact type/presence and unknown-field policy **Pending**; no request without explicit consent | B05 §4, §6, §13.1, §13.3; ADR-003 |
| Request | `expectedRouteRevision` | `Revision` | `Req` | `No` | `None` | Binds `RoutePolicy.revision`; mismatch → `REVISION_CONFLICT` | B05 §6, §13.1; matrix §3.4 |
| Response | `FirstUseAuthorizationRef` | 7-field object (`authorizationId`, `candidateId`, `routeRevision`, `sourceConnectionRevision`, `credentialRevision`, `expiresAt`, `status`) | `Req` on success | `No` | `None` | All 7 fields `Req`, non-nullable, `additionalProperties: false`; `status` enum `authorized`/`consumed`/`expired`/`revoked` | B05 §13.1; `queries.schema.json` §4.17 |
| Error | `AppError` | Closed `Result` error branch | Conditional | `No` | `None` | `FIRST_USE_AUTH_REQUIRED`, `FIRST_USE_AUTH_EXPIRED`, `FIRST_USE_AUTH_CONSUMED`, `REVISION_CONFLICT` (§11, §14); per-code retryability and detail allowlist **Pending** | B05 §6, §11, §14; C-08 |

#### `clients.applySync` (Partial)

| Direction | Field | Type | Presence | Nullable | Default | Omission / null / empty / unknown-field semantics | Source |
|---|---|---|---|---|---|---|---|
| Request | `previewId` | `Id` (from `DiffPreview`) | `Req` | `No` | `None` | Empty rejected; revalidated with target fingerprint at Apply; request object unknown-field policy Pending | B05 §8; matrix §3.6 |
| Request | `confirmation` | Server-issued confirmation token (shape Pending) | `Req` | `No` | `None` | Explicit user confirmation bound to `previewId`; exact fields, nullability and unknown-field policy **Pending** | B05 §8, §14 |
| Request | `idempotencyKey` | Representation Pending | `Required` (§14 Apply rule) | `No` | `None` | Scope, storage and retention **Pending**; not `previewId` and not `operationId` | B05 §14, §18; matrix §3.6 |
| Response | `OperationRef` | `{ operationId, status }` | `Req` on success | `No` | `None` | Both fields `Req`, `additionalProperties: false`; final write outcome from Operation/SyncReceipt, not from `OperationRef` alone | B05 §2, §8; `common.schema.json` |
| Error | `AppError` | Closed `Result` error branch | Conditional | `No` | `None` | `TARGET_CHANGED_SINCE_PREVIEW`, `BACKUP_FAILED`, `ATOMIC_WRITE_FAILED`, `SYNC_NEEDS_RECONCILIATION` (§8, §11, §14); per-code retryability and detail allowlist **Pending** | B05 §8, §11, §14; C-08 |

#### `clients.applyRestore` (Partial)

| Direction | Field | Type | Presence | Nullable | Default | Omission / null / empty / unknown-field semantics | Source |
|---|---|---|---|---|---|---|---|
| Request | `previewId` | `Id` (from `RestorePreview`) | `Req` | `No` | `None` | Empty rejected; revalidates current file fingerprint and backup at Apply; request unknown-field policy Pending | B05 §8, §13.5; matrix §3.6 |
| Request | `confirmation` | Server-issued confirmation token (shape Pending) | `Req` | `No` | `None` | Explicit user confirmation; exact fields and unknown-field policy **Pending** | B05 §8, §13.5, §14 |
| Request | `idempotencyKey` | Representation Pending | `Required` (§14 Apply rule) | `No` | `None` | Scope, storage and retention **Pending** | B05 §14, §18 |
| Response | `OperationRef` | `{ operationId, status }` | `Req` on success | `No` | `None` | Both fields `Req`, `additionalProperties: false`; new immutable Receipt produced after verification | B05 §2, §8, §13.5; 06 §7.2 |
| Error | `AppError` | Closed `Result` error branch | Conditional | `No` | `None` | `TARGET_CHANGED_SINCE_PREVIEW`, `RESTORE_FAILED`, `BACKUP_FAILED`, `ATOMIC_WRITE_FAILED`, `SYNC_NEEDS_RECONCILIATION` (§11, §14); per-code retryability/detail allowlist **Pending** | B05 §8, §11, §13.5, §14; C-08 |

### 5.3 Command DTO coverage ledger (all remaining 71 commands + 1 alias)

Every row below corresponds 1:1 to a **Pending** row in the PR #32 mutation matrix. Named fields are taken verbatim from Blueprint 05 signatures; **presence, nullability, default, omission, null, empty-value and unknown-field semantics for those request objects are Pending** unless explicitly stated in §4 or §5.1–5.2. No response DTO or error mapping is invented.

#### Source (7 Blocked)

| Command | Normative request field names (attributes Pending) | Response (normative) | Error status | DTO state | Blocking Pending items / matrix ref |
|---|---|---|---|---|---|
| `source.create` | `name`, `driverId`, `baseUrl`, `protocolProfile` | `SourceSummary` (§4.1) | Per-command mapping Pending | Blocked | Field attributes, unknown-field policy, per-code details; matrix §3.1 |
| `source.update` | `sourceId`, `patch`, `expectedRevision` | `SourceSummary` (§4.1) | `REVISION_CONFLICT`; details Pending | Blocked | `patch` field DTO, attributes, unknown-field policy; matrix §3.1 |
| `source.list` | `filter`, `pagination` | `SourceSummary[]` cursor response (§3.3 shape) | Cursor validation code Pending | Blocked | Filter fields, cursor/pageSize attributes and bounds; matrix §3.1 |
| `source.testConnection` | `sourceId`, `credentialId` | `OperationRef` (§2.1) | Per-command mapping Pending | Blocked | Multi-revision binding fields, idempotency representation; matrix §3.1 |
| `source.get` | `sourceId` | Return DTO unspecified (`SourceSummary` in §3) | Per-command mapping Pending | Blocked | Explicit return signature and error mapping; matrix §3.1 |
| `source.archive` | `sourceId`, `expectedRevision` | Return DTO unspecified | Per-command mapping Pending | Blocked | Return DTO, field attributes; matrix §3.1 |
| `source.previewArchive` | `sourceId` | `ImpactPreview` binding unspecified (§4.11) | Concrete code Pending | Blocked | Preview binding fields, previewId/confirmation shape; matrix §3.1 |

#### Credential (10 Blocked)

| Command | Normative request field names (attributes Pending) | Response (normative) | Error status | DTO state | Blocking Pending items / matrix ref |
|---|---|---|---|---|---|
| `credential.create` | `sourceId`, `displayName?`, `authMode`, `secretInput?` | `CredentialSummary` (§4.2) | Per-command mapping Pending | Blocked | `secretInput` write-only field attributes, `displayName` nullability, unknown-field policy; matrix §3.2 |
| `credential.update` | `credentialId`, `metadataPatch`, `expectedRevision` | `CredentialSummary` (§4.2) | `REVISION_CONFLICT`; details Pending | Blocked | `metadataPatch` field DTO and nullability; matrix §3.2 |
| `credential.rotateSecret` | `credentialId`, `secretInput`, `expectedRevision` | `CredentialSummary` masked (§4.2) | Per-command mapping Pending | Blocked | `secretInput` attributes, unknown-field policy; matrix §3.2 |
| `credential.list` | `sourceId`, `pagination` | `CredentialSummary[]` cursor response | Cursor validation code Pending | Blocked | Filter fields, cursor/pageSize attributes and bounds; matrix §3.2 |
| `credential.previewDisable` | `credentialId` | `ImpactPreview` (§4.11) | Concrete code Pending | Blocked | Exact bound revisions/fingerprints, preview token shape; matrix §3.2 |
| `credential.setEnabled` | `credentialId`, `enabled`, `expectedRevision` | `CredentialSummary` + impact | Per-command impact/error mapping Pending | Blocked | Impact DTO shape, field attributes; matrix §3.2 |
| `credential.previewDelete` | `credentialId` | `ImpactPreview` (§4.11) | Concrete code Pending | Blocked | Exact bound revisions/fingerprints, `confirmImpactToken` shape; matrix §3.2 |
| `credential.delete` | `credentialId`, `confirmImpactToken`, `expectedRevision` | `void` | `TARGET_CHANGED_SINCE_PREVIEW`, `REVISION_CONFLICT`; details Pending | Blocked | Token binding fields, idempotency representation; matrix §3.2 |
| `credential.discoverModels` | `credentialId`, `options` | `OperationRef` | Per-command mapping Pending | Blocked | `options` DTO, revision capture fields; matrix §3.2 |
| `credential.testModelAccess` | `credentialId`, `providerModelId`, `testProfile`, `feeConsent: { confirmed: true, noticeVersion }` | `OperationRef` | Per-command mapping Pending | Blocked | `testProfile`, `noticeVersion` attributes, revision capture fields; matrix §3.2 |

#### Catalog (15 Blocked + 1 alias)

| Command | Normative request field names (attributes Pending) | Response (normative) | Error status | DTO state | Blocking Pending items / matrix ref |
|---|---|---|---|---|---|
| `catalog.createUnifiedModel` | `displayName`, `expectedRevision?` | Return DTO unspecified | Validation; `REVISION_CONFLICT` only if collection revision accepted | Blocked | ExpectedRevision target, return DTO; matrix §3.3 |
| `catalog.createManualProviderModel` | `sourceId`, `upstreamModelId`, `displayName?` | Return DTO unspecified | Per-command mapping Pending | Blocked | Parent revision semantics, return DTO; matrix §3.3 |
| `catalog.listModels` | `filter`, `page` | Return DTO unspecified | Cursor validation code Pending | Blocked | Paginated request/response DTO, filter/bounds; matrix §3.3 |
| `catalog.getModel` | `modelId` | Return branch unspecified (`UnifiedModelView` / `ProviderModelView` §4.8, §4.4) | Per-command mapping Pending | Blocked | Return union DTO and error mapping; matrix §3.3 |
| `catalog.listProviderModels` | `sourceId`, `filter` | Return DTO unspecified | Per-command mapping Pending | Blocked | Pagination/filter DTO, bounds; matrix §3.3 |
| `catalog.getCredentialAccess` | `providerModelId` | `CredentialAccessView` (§4.5) implied by §3 | Per-command mapping Pending | Blocked | Explicit return signature and error mapping; matrix §3.3 |
| `catalog.getCapabilities` | `providerModelId` | `ModelCapabilitiesView` (§4.20) | Per-command mapping Pending | Blocked | Explicit request field attributes, per-code details; matrix §3.3 |
| `catalog.updateCapabilityOverrides` | `providerModelId`, `patch`, `expectedRevision` | `ModelCapabilitiesView` (§4.20) | `REVISION_CONFLICT` only if revision defined; exact patch DTO Pending | Blocked | Field-level patch DTO, nullable field list, revision target (ADR-012 §4, B05 §15); matrix §3.3 |
| `catalog.clearCapabilityOverrides` | `providerModelId`, `fields`, `expectedRevision` | `ModelCapabilitiesView` (§4.20) | `REVISION_CONFLICT` only if revision defined; empty `fields` no-op | Blocked | `fields` enum/DTO, nullable list, revision target; matrix §3.3 |
| `catalog.getCapabilityEnrichmentSettings` | None named | `CapabilityEnrichmentSettingsView` (§4.21) | Per-command mapping Pending | Blocked | Per-code error mapping; matrix §3.3 |
| `catalog.updateCapabilityEnrichmentSettings` | `{ enabled, sourceOverrides? }`, `expectedRevision` | `CapabilityEnrichmentSettingsView` (§4.21) | `REVISION_CONFLICT`; details Pending | Blocked | Patch attributes, unknown-field policy, per-code details; matrix §3.3 |
| `catalog.suggestNormalization` | `providerModelIds` | Reasons + confidence DTO unspecified | Per-command mapping Pending | Blocked | Return DTO, attributes; advisory only (C-03); matrix §3.3 |
| `catalog.bindProviderModel` | `providerModelId`, `unifiedModelId`, `expectedRevision` | Referencing Route / Assignment list (§13.3); full DTO Pending | `MODEL_BINDING_MISMATCH`; details Pending | Blocked | Revision target, bound dependent revisions, result DTO; matrix §3.3 |
| `catalog.unbindProviderModel` | `providerModelId`, `expectedRevision` | Referencing Route / Assignment list (§13.3); full DTO Pending | `MODEL_BINDING_MISMATCH`; details Pending | Blocked | Revision target, binding fields, result DTO; matrix §3.3 |
| `catalog.updateUnifiedModel` | `modelId`, `patch`, `expectedRevision` | Return DTO unspecified | Patch semantics §15; `REVISION_CONFLICT` only if revision defined | Blocked | Revision target, patch DTO, return DTO; matrix §3.3 |
| `catalog.getCapabilityEvidence` (migration alias) | Inherits `catalog.getCapabilities` | `ModelCapabilitiesView` (§4.20) | Inherits `catalog.getCapabilities` | Blocked | Legacy alias only; not a separate command; matrix §3.3 note |

#### Routing (10 Blocked)

| Command | Normative request field names (attributes Pending) | Response (normative) | Error status | DTO state | Blocking Pending items / matrix ref |
|---|---|---|---|---|---|
| `routing.listPolicies` | `filter` | `RoutePolicyView[]` cursor response (§4.10 shape) | Cursor validation code Pending | Blocked | Filter/cursor/pageSize attributes and bounds; matrix §3.4 |
| `routing.getPolicy` | `policyId` | `RoutePolicyView` (§4.10) implied | Per-command mapping Pending | Blocked | Explicit return signature and error mapping; matrix §3.4 |
| `routing.createPolicy` | `publicModelId`, `unifiedModelId` | Return DTO unspecified | `PUBLIC_MODEL_ID_CONFLICT`; details Pending | Blocked | Collection revision semantics, return DTO; matrix §3.4 |
| `routing.addCandidate` | `policyId`, `providerModelId`, `credentialId`, `firstUsePolicy`, `expectedRevision` | Return DTO unspecified | `REVISION_CONFLICT` + readiness codes (§11 catalog) | Blocked | Field attributes, return DTO, per-code details; matrix §3.4 |
| `routing.removeCandidate` | `policyId`, `candidateId`, `expectedRevision` | Return DTO unspecified | `REVISION_CONFLICT`; details Pending | Blocked | Field attributes, return DTO; matrix §3.4 |
| `routing.reorderCandidates` | `policyId`, `orderedCandidateIds`, `expectedRevision` | Return DTO unspecified | `REVISION_CONFLICT`; details Pending | Blocked | Array attributes/empty meaning, return DTO; matrix §3.4 |
| `routing.updatePolicy` | `policyId`, `patch`, `expectedRevision` | Return DTO unspecified | `REVISION_CONFLICT`; details Pending | Blocked | `patch` DTO, return DTO; matrix §3.4 |
| `routing.validatePolicy` | `policyId` | Blocking reasons list; full DTO Pending | `ROUTE_NOT_READY`, `MODEL_BINDING_MISMATCH`, `MODEL_ACCESS_EVIDENCE_STALE`, `PROTOCOL_CAPABILITY_UNSUPPORTED` | Blocked | Reasons DTO, per-code details; matrix §3.4 |
| `routing.publishPolicy` | `policyId`, `expectedRevision` | Return DTO unspecified | `REVISION_CONFLICT`, `ROUTE_NOT_READY`, `FIRST_USE_AUTH_REQUIRED` | Blocked | Return DTO, runtime revision result shape; matrix §3.4 |
| `routing.disablePolicy` | `policyId`, `expectedRevision` | Return DTO unspecified | `REVISION_CONFLICT`; details Pending | Blocked | Field attributes, return DTO; matrix §3.4 |

#### Gateway Desktop IPC (7 Blocked)

| Command | Normative request field names (attributes Pending) | Response (normative) | Error status | DTO state | Blocking Pending items / matrix ref |
|---|---|---|---|---|---|
| `gateway.listModels` | None named | OpenAI-compatible `GET /v1/models` response shape (§7); separate from HTTP contract (§17) | `GATEWAY_AUTH_FAILED` catalog; details Pending | Blocked | Desktop IPC response DTO fields, per-code details; matrix §3.5 |
| `gateway.getStatus` | None named | Status DTO unspecified | Per-command mapping Pending | Blocked | Status DTO fields and error mapping; matrix §3.5 |
| `gateway.start` | `options` | `OperationRef` or status (§7) | Per-command mapping Pending | Blocked | `options` DTO, revision/start concurrency semantics; matrix §3.5 |
| `gateway.stop` | None named | `OperationRef` (§7) | Per-command mapping Pending | Blocked | Revision/stop concurrency semantics, error mapping; matrix §3.5 |
| `gateway.updateSettings` | `patch`, `expectedRevision` | Return DTO unspecified | `REVISION_CONFLICT` only if revision target defined | Blocked | Settings revision target, patch DTO, return DTO; matrix §3.5 |
| `gateway.rotateLocalCredential` | None named | One-time reveal or explicit secure display flow (§7) | `GATEWAY_AUTH_FAILED` catalog; details Pending | Blocked | Dedicated sensitive result DTO and reveal semantics; matrix §3.5 |
| `gateway.getClientConnectionInfo` | None named | base URL, model IDs, masked key, copy capability (§7) | Per-command mapping Pending | Blocked | Connection info DTO fields and error mapping; matrix §3.5 |

#### Clients (17 Blocked; `applySync` and `applyRestore` are Partial in §5.2)

| Command | Normative request field names (attributes Pending) | Response (normative) | Error status | DTO state | Blocking Pending items / matrix ref |
|---|---|---|---|---|---|
| `clients.listAdapters` | None named | Adapter view DTO unspecified | Per-command mapping Pending | Blocked | Adapter DTO and error mapping; matrix §3.6 |
| `clients.detectInstallations` | `adapterId?` | `OperationRef` (§8) | `TARGET_AMBIGUOUS` catalog; details Pending | Blocked | `adapterId` attributes, per-code details; matrix §3.6 |
| `clients.listInstallations` | None named | Installation view DTO unspecified | Per-command mapping Pending | Blocked | Installation DTO and error mapping; matrix §3.6 |
| `clients.listTargets` | `installationId` | Target view DTO unspecified | Per-command mapping Pending | Blocked | Target DTO and error mapping; matrix §3.6 |
| `clients.listAssignments` | `targetId` | `ClientRouteAssignmentView` (§4.6) implied | Per-command mapping Pending | Blocked | Explicit return signature and error mapping; matrix §3.6 |
| `clients.upsertAssignment` | `targetId`, `routePolicyId`, `assignment`, `expectedRevision` | Return DTO unspecified | `REVISION_CONFLICT`; details Pending | Blocked | `assignment` DTO, field attributes, return DTO; matrix §3.6 |
| `clients.removeAssignment` | `targetId`, `assignmentId`, `expectedRevision` | Return DTO unspecified | `REVISION_CONFLICT`; details Pending | Blocked | Field attributes, return DTO; matrix §3.6 |
| `clients.previewStopManaging` | `targetId` | Three-state difference Preview DTO (§13.4); full DTO Pending | Concrete code Pending | Blocked | Preview DTO, bound revision/fingerprint fields; matrix §3.6 |
| `clients.stopManaging` | `targetId`, `confirmation` | Return DTO unspecified | `TARGET_CHANGED_SINCE_PREVIEW`, `REVISION_CONFLICT` | Blocked | Confirmation shape, exact bound fields, return DTO; matrix §3.6 |
| `clients.previewCleanupManagedEntries` | `targetId` | Preview DTO unspecified | Concrete code Pending; ownership conflicts blocking | Blocked | Preview DTO; no Apply command defined in Blueprint 05; matrix §3.6 |
| `clients.confirmTarget` | `targetId`, `path` | Return DTO unspecified | `TARGET_AMBIGUOUS` catalog; details Pending | Blocked | `path` field attributes, return DTO; matrix §3.6 |
| `clients.previewSync` | `targetId`, `syncPlan` | `DiffPreview` (§4.14) | Concrete code Pending | Blocked | `syncPlan` DTO, request field attributes, per-code details; matrix §3.6 |
| `clients.getSyncReceipt` | `receiptId` | `SyncReceipt` (§4.15) implied | Per-command mapping Pending | Blocked | Explicit return signature and error mapping; matrix §3.6 |
| `clients.listBackups` | `targetId`, `pagination` | Backup view DTO unspecified | Cursor validation code Pending | Blocked | Backup DTO, cursor/pageSize bounds; matrix §3.6 |
| `clients.previewRestore` | `backupId`, `targetId` | `RestorePreview` (§4.16) | Concrete code Pending | Blocked | Request field attributes, per-code details; matrix §3.6 |
| `clients.getSyncJournal` | `executionId` | Journal view DTO unspecified | Per-command mapping Pending | Blocked | Journal DTO and error mapping; matrix §3.6 |
| `clients.reconcileSync` | `executionId` | Return DTO unspecified | `SYNC_NEEDS_RECONCILIATION` | Blocked | Reconciliation outcome DTO, field attributes; matrix §3.6 |

#### Operations and Activity (5 Blocked; `operations.get` and `operations.cancel` are Complete in §5.1)

| Command | Normative request field names (attributes Pending) | Response (normative) | Error status | DTO state | Blocking Pending items / matrix ref |
|---|---|---|---|---|---|
| `operations.list` | `filter`, `pagination` | `OperationView[]` cursor response (§4.18 fields) | Cursor validation code Pending | Blocked | Filter/cursor/pageSize attributes and bounds; matrix §3.7 |
| `operations.getResult` | `operationId` | Result DTO unspecified (`OperationView` is a status snapshot) | `OPERATION_NOT_FOUND` where existence required; result mapping Pending | Blocked | Result/error DTO; matrix §3.7 |
| `activity.list` | `filter`, `page` | Event view DTO unspecified | Cursor validation code Pending | Blocked | Event view DTO, filter/cursor bounds; matrix §3.8 |
| `activity.getRequestTrace` | `traceId` | Trace DTO unspecified; `clientIdentity` may be `unknown` (§13.6) | Per-command mapping Pending | Blocked | Trace DTO with Secret/Prompt/Response exclusion by construction; matrix §3.8 |
| `activity.exportDiagnostics` | `filter`, `redactionProfile` | `OperationRef` (§9) | Per-command mapping Pending | Blocked | Export-preview/scope DTO, confirmation token fields; matrix §3.8 |

## 6. Coverage and consistency summary

| Category | Count | DTO state | Notes |
|---|---:|---|---|
| Shared view / preview / authorization DTOs in `contracts/v1/queries.schema.json` | 21 | **Complete** at schema field level | All have `additionalProperties: false`, explicit `required` lists, no `default`; 3 nullable fields; §4 |
| Shared command/error DTOs in `contracts/v1/operations.schema.json` | 4 | **Complete** | `OperationGetRequest`, `OperationGetResponse`, `OperationCancelRequest`, `OperationCancelResponse`; §5.1 |
| Commands with field-level Complete Request/Response/Error DTOs | 2 | **Complete** | `operations.get`, `operations.cancel`; both have runtime handlers |
| Matrix-Accepted commands with Partial field-level DTOs | 3 | **Partial** | `routing.authorizeFirstUse`, `clients.applySync`, `clients.applyRestore` (per-code details or confirmation shape Pending) |
| Matrix-Pending commands | 71 | **Blocked** | All listed in §5.3; plus 1 migration alias |
| Total canonical Desktop IPC commands considered | **76** (+1 alias) | **2 Complete / 3 Partial / 71 Blocked** | 1:1 with PR #32 matrix rows |

Consistency verification against authoritative sources:

1. Every command row in PR #32's [IPC-COMMAND-MUTATION-MATRIX.md](IPC-COMMAND-MUTATION-MATRIX.md) is considered exactly once; no matrix `Pending` row is promoted to `Accepted` or to field-level `Complete`.
2. Mutation fields (`expectedRevision`, `idempotencyKey`, `operationId`, `previewId`/`confirmation`) follow §3.1 and the PR #32 matrix; key scope/storage/retention remain Pending globally.
3. Pagination contracts follow §3.3 and Blueprint 05 §16; no page-size bounds, cursor encoding, expiry or filter fields are invented.
4. Error contracts use only the existing 31-code `AppErrorCode` enum and the 4 closed `AppErrorDetails` kinds; the Operation error mapping is reproduced from Blueprint 05 §9 and checked by `pnpm check:contracts`.
5. C-01–C-10 statuses in [IPC-CONTRACT-INVENTORY.md](IPC-CONTRACT-INVENTORY.md) and [IPC-CONTRACT-DECISIONS.md](IPC-CONTRACT-DECISIONS.md) are unchanged: C-04 remains Pending, C-08 numeric bounds remain Pending, C-02 delivery remains Pending, Source purge/retention and ADR-009 tooling remain Deferred.
6. Gateway HTTP is not mixed into Desktop IPC; `contracts/spikes/adr-009/` is not treated as production schema.
7. No claim is made that the JSON snapshot Operation store is production-ready or multiprocess-safe.

No residual migration-alias status discrepancy is asserted here: the `catalog.getCapabilities` row is treated as **Pending** in the PR #32 matrix and therefore **Blocked** for field-level DTO completeness. The migration alias `catalog.getCapabilityEvidence` inherits that command's eventual contract and is not counted as a separate canonical command.

Normative references: [05-api-ipc-contracts.md](../blueprint/v3/05-api-ipc-contracts.md), [ADR-009](../blueprint/v3/adr/ADR-009-ipc-operations-and-event-consistency.md), [ADR-012](../blueprint/v3/adr/ADR-012-model-capability-auto-enrichment.md), [04-domain-data-model.md](../blueprint/v3/04-domain-data-model.md), [06-sequences-state-machines.md](../blueprint/v3/06-sequences-state-machines.md), [IPC-CONTRACT-INVENTORY.md](IPC-CONTRACT-INVENTORY.md), [IPC-COMMAND-MUTATION-MATRIX.md](IPC-COMMAND-MUTATION-MATRIX.md), [IPC-CONTRACT-DECISIONS.md](IPC-CONTRACT-DECISIONS.md).


## 7. Coverage checker limits

`scripts/check-ipc-dto-coverage.mjs` is a structural completeness gate. It verifies the canonical command inventory, matrix/ledger row correspondence, recorded Request/Response/Error field evidence, status totals, and the reviewed schema-generation allowlist. It does **not** independently prove that each recorded field semantic matches Blueprint 05, nor does it infer business meaning from prose. Field-level correctness remains a normative-source review responsibility; generated-schema parity tests only prove agreement with the schema that was authored. Do not describe a green coverage check as a semantic audit of all 76 commands.
