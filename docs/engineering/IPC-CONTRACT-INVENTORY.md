# V3 IPC Contract Inventory & Gap Register

> Status: **Engineering analysis artifact — not a replacement for Blueprint 05 or ADR-009.**  
> Baseline reviewed: Frozen Blueprint 1.2.2.  
> Source: `docs/blueprint/v3/05-api-ipc-contracts.md`, with semantic checks against ADR-009, Domain/Data Model and state-machine requirements.  
> Purpose: inventory the real contract surface before promoting the ADR-009 code-generation candidate into production contracts.

## 1. Review result

Blueprint 05 is a contract catalogue, not yet a complete machine-readable contract specification. It names the major operations and illustrates important DTOs, but many operation inputs/outputs are still shorthand signatures; event payloads are only named, not fully defined; pagination/filter shapes, error detail variants, nullable/omitted semantics and several mutation revisions are not consistently specified.

Therefore the representative ADR-009 spike must not be mistaken for the production contract inventory. The next implementation gate is to resolve the items in this register before generating production Rust/TypeScript DTOs.

### Inventory snapshot

| Area | Named surface in Blueprint 05 | Current completeness |
|---|---|---|
| Common primitives | Id, IsoDateTime, OperationStatus, AppError, Result<T>, OperationRef | Partial: primitive constraints and exact wire representation are open |
| Query DTOs | SourceSummary, CredentialSummary, ProviderModelView, CredentialAccessView, ClientRouteAssignmentView, CapabilityEvidenceView, UnifiedModelView, RoutePolicyView, RouteCandidateView | Shapes illustrated; nested enum/optional/null policies need explicit contracts |
| Source | create, update, list, testConnection, get, archive, previewArchive (if impact preview is retained) | Archive is the accepted lifecycle action; no Source hard-delete command is in scope |
| Credential | create, update, rotateSecret, list, previewDisable, setEnabled, previewDelete, delete, discoverModels, testModelAccess | Strong semantics, but several request/result DTOs are not fully defined |
| Catalog | create/list/get models, provider models, access/evidence, normalization, binding | Naming conflict between confirm/split and bind/unbind operations |
| Routing | list/get/create policy, candidate mutations, validate, authorizeFirstUse, publish, disable | Important rules described; command-specific DTOs and error variants need formalization |
| Gateway | status/start/stop/settings/local credential/client connection info; HTTP GET /v1/models | IPC and Gateway HTTP contract must remain separate |
| Clients | adapter/install/target/assignment management, sync/restore/receipt, journal/reconcile | Workflow is detailed; payload shapes, adapter-specific ownership values and interruption results remain partial |
| Operations | list/get/cancel/getResult | Query paging, cancellation result and terminal state DTOs need formalization |
| Activity | list/getRequestTrace/exportDiagnostics | Trace and export DTOs / redaction profile need formalization |
| Events | 10 named event types + versioned AppEvent envelope | Accepted direction: required subject, per-subject sequence, conditional subjectRevision, closed versioned union; payload schemas remain incomplete |
| Errors | Initial error-code catalogue plus ADR-009 decisions | Code-specific allowlisted details and retry policy need machine-readable definitions; ADR-009 already defines REVISION_CONFLICT and Blueprint enumeration must be reconciled |

The catalogue above is an inventory of named surface area, not a claim that all of these contracts are currently executable or implemented.

## 2. Common schema candidates

The following concepts should become shared contract definitions only after their exact wire semantics are approved:

| Concept | Blueprint source | Contract work required |
|---|---|---|
| `Id` | `type Id = string` | Decide format/length constraints without leaking persistence-specific IDs |
| `IsoDateTime` | `type IsoDateTime = string` | Formalize RFC 3339/date-time profile and UTC/offset policy |
| `OperationStatus` | queued/running/cancelling/succeeded/failed/cancelled/needs_reconciliation | Accepted: public wire status includes `cancelling`; wire DTO remains independent of Domain enum |
| `AppError` | code/message/retryable/subject?/details?/correlationId? | Define safe per-code details; arbitrary details must not become a Secret/logging channel |
| `Result<T>` | tagged success/error union | Decide whether this is the actual serialized envelope or a Tauri transport convention |
| `OperationRef` | operationId/status | Define whether initial status is guaranteed and how the later Operation snapshot is queried |
| Revision | expected_revision / revision | Decide integer width, monotonicity, missing-vs-null semantics and conflict response |
| Pagination | filter/page/cursor references | Define stable cursor, ordering, tie-breaker, filter binding and limits |
| Safe JSON | `unknown`, `Record<string, unknown>` | Accepted policy: bounded recursive JSON for intentional dynamic values; code-specific allowlisted AppError details; numeric limits remain pending evidence-based review |

## 3. Operation inventory

### 3.1 Source and Credential

**Source**
- `source.create`
- `source.update`
- `source.list`
- `source.testConnection`
- `source.get` (added in Review Revision 1.1)
- `source.archive` (added in Review Revision 1.1)
- `source.previewArchive` (proposed canonical impact-preview name if the flow is retained; `source.previewDelete` is not accepted)

**Credential**
- `credential.create`
- `credential.update`
- `credential.rotateSecret`
- `credential.list`
- `credential.previewDisable`
- `credential.setEnabled`
- `credential.previewDelete`
- `credential.delete`
- `credential.discoverModels`
- `credential.testModelAccess`

Review findings:
- `credential.list`, `credential.previewDisable` and `credential.previewDelete` appear in both the initial section and Review Revision 1.1. Treat them as duplicate documentation entries, not separate operations.
- **Accepted C-05:** Source removal in this scope is archive. Do not add `source.delete` / `source.confirmDelete`; if impact preview is needed, use `source.previewArchive`. Archive must not cascade-delete credentials, model bindings or historical records. Permanent purge/retention policy remains out of scope.
- `credential.create.secretInput` is a write-only input. No ordinary response or query may echo it. The one-time local Gateway credential flow also needs a separate, explicitly one-time reveal DTO; it must not be conflated with upstream Credential secrets.
- `credential.testModelAccess` requires fee consent and a long-running Operation. Its request must preserve the notice version and confirmation fact for audit without storing Prompt/Response or Secret.

### 3.2 Catalog

Initial names:
- `catalog.createUnifiedModel`
- `catalog.createManualProviderModel`
- `catalog.listModels`
- `catalog.getModel`
- `catalog.listProviderModels`
- `catalog.getCredentialAccess`
- `catalog.getCapabilityEvidence`
- `catalog.suggestNormalization`
- `catalog.confirmBinding`
- `catalog.splitBinding`
- `catalog.updateUnifiedModel`

**Accepted C-03:** canonical mutations are `catalog.bindProviderModel` and `catalog.unbindProviderModel`. `catalog.suggestNormalization` remains advisory and separate. The Blueprint 05 §§5/13.3 revision must remove the competing `confirmBinding/splitBinding` names; do not implement aliases.

### 3.3 Routing

- `routing.listPolicies`
- `routing.getPolicy`
- `routing.createPolicy`
- `routing.addCandidate`
- `routing.removeCandidate`
- `routing.reorderCandidates`
- `routing.updatePolicy`
- `routing.validatePolicy`
- `routing.authorizeFirstUse`
- `routing.publishPolicy`
- `routing.disablePolicy`

The single-use authorization request must include explicit fee consent version and expected route revision. The authorization reference includes candidate, route/source/credential revisions, expiration and status. Consumption is an atomic upstream-attempt boundary, not a reusable permission flag.

### 3.4 Gateway

IPC surface:
- `gateway.getStatus`
- `gateway.start`
- `gateway.stop`
- `gateway.updateSettings`
- `gateway.rotateLocalCredential`
- `gateway.getClientConnectionInfo`

Separate Gateway HTTP surface:
- `GET /v1/models` — OpenAI-compatible public model listing. This is not a desktop IPC command and should live in the Gateway HTTP contract set, with its own request/response and authentication tests.

The local Gateway API Key is distinct from every upstream Provider Credential. A one-time reveal response must be modeled as a separate sensitive result type and must not be reused as a general read DTO.

### 3.5 Clients

- `clients.listAdapters`
- `clients.detectInstallations`
- `clients.listInstallations`
- `clients.listTargets`
- `clients.listAssignments`
- `clients.upsertAssignment`
- `clients.removeAssignment`
- `clients.previewStopManaging`
- `clients.stopManaging`
- `clients.previewCleanupManagedEntries`
- `clients.confirmTarget`
- `clients.previewSync`
- `clients.applySync`
- `clients.getSyncReceipt`
- `clients.listBackups`
- `clients.previewRestore`
- `clients.applyRestore`
- `clients.getSyncJournal`
- `clients.reconcileSync`

The Client Sync contract set must preserve Desired Assignment, Last Applied Managed Projection and Observed External State as separate facts. Ownership classification is not a generic string: it must be a closed set with explicit conflict/unknown behavior. Apply/Restore results need Journal stage, before/after fingerprints, Backup reference, verification level and a reconciliation outcome.

### 3.6 Operations and Activity

**Operations**
- `operations.list`
- `operations.get`
- `operations.cancel`
- `operations.getResult`

**Activity**
- `activity.list`
- `activity.getRequestTrace`
- `activity.exportDiagnostics`

These surfaces need explicit cursor DTOs, stable ordering, cancellation boundary results and export-preview/receipt definitions. Trace DTOs must guarantee Secret and Prompt/Response exclusion by construction, not merely by a comment.

## 4. Event inventory and consistency gaps

Named event types:
- `operation.updated`
- `credential.connection_tested`
- `credential.discovery_progress`
- `catalog.updated`
- `routing.revision_published`
- `gateway.status_changed`
- `gateway.request_completed`
- `client.target_detected`
- `client.sync_progress`
- `client.sync_completed`

The current generic `AppEvent<T>` includes `eventId`, `occurredAt`, `eventType`, optional `subject`, optional `operationId`, and `payload`. ADR-009 additionally requires `subject_revision` and monotonic `sequence`.

**Accepted C-02 / C-10 envelope direction:**
- Every event has a required `{ type, id }` subject and positive monotonic sequence within that subject's stream.
- `subjectRevision` is present only when the subject is a revisioned aggregate. `operation.updated` uses Operation as its subject; `operationId` is optional correlation/reference data for events about another subject.
- `eventId` is globally unique for deduplication; timestamps are diagnostic only and never define order.
- Consumers reject stale sequence values and query the authoritative subject/Operation on gaps or conflicting revision facts. Query remains authoritative.
- Sequence allocation must be durable across process restarts and atomic with the state transition/outbox record. This does not approve durable replay or cross-process delivery guarantees.
- Event types form a closed discriminated union per contract version. Unknown types are safely ignored and cause re-query/resynchronization; semantic breaks require a versioned contract change.

**Accepted C-06 — auth semantics:** `source.testConnection(sourceId, credentialId)` tests authentication/access using the specified Credential. Keep `credential.connection_tested` as the single result event with Credential as subject and Source as contextual reference. Do not emit a `source.connection_tested` alias. The contract must state that endpoint-only reachability is not what this operation promises.

No event may include Secret, Authorization headers, full Prompt/Response, or unredacted target paths.

## 5. Error inventory and required work

The Blueprint 05 catalogue currently enumerates 23 codes. ADR-009 already defines `REVISION_CONFLICT`; reconcile the Blueprint enumeration with that accepted ADR code rather than treating it as a newly invented error. The currently enumerated codes are:
`SOURCE_NOT_FOUND`, `DRIVER_UNSUPPORTED`, `CREDENTIAL_INVALID`, `CREDENTIAL_DISABLED`, `MODEL_ACCESS_UNKNOWN`, `MODEL_NOT_ACCESSIBLE`, `ROUTE_NOT_READY`, `PROTOCOL_CAPABILITY_UNSUPPORTED`, `GATEWAY_AUTH_FAILED`, `TARGET_AMBIGUOUS`, `TARGET_CHANGED_SINCE_PREVIEW`, `BACKUP_FAILED`, `ATOMIC_WRITE_FAILED`, `RESTORE_FAILED`, `OPERATION_CANCELLED`, `MODEL_BINDING_MISMATCH`, `PUBLIC_MODEL_ID_CONFLICT`, `MODEL_ACCESS_EVIDENCE_STALE`, `FIRST_USE_AUTH_REQUIRED`, `FIRST_USE_AUTH_EXPIRED`, `FIRST_USE_AUTH_CONSUMED`, `SYNC_NEEDS_RECONCILIATION`, `CREDENTIAL_DATA_UNAVAILABLE`.

For every code, the production schema must specify:
- stable code (enum or extensible registry policy);
- safe user-facing message policy (localized separately; do not serialize arbitrary backend text);
- retryable semantics;
- optional subject type and ID;
- code-specific, redacted detail schema;
- correlation ID;
- mapping from infrastructure/provider errors without raw headers, body, secrets, Rust Debug, or sensitive file paths.

**Accepted C-08 policy:** the current `details: Record<string, unknown>` is too open for a production boundary. Use code-specific allowlisted detail schemas; only intentionally dynamic values (such as capability evidence) use a bounded recursive JSON type. Reject over-limit values rather than silently truncating them. Candidate numeric limits in the decision record are not approved; validate representative payloads before proposing final values.

## 6. Cross-document inconsistencies to resolve

| ID | Source A | Source B | Issue | Required resolution |
|---|---|---|---|---|
| C-01 | Blueprint 05 §2 | ADR-009 | OperationStatus omits `cancelling`, while ADR-009 includes it | Accepted: include `cancelling` in the public wire status; revise Blueprint 05 §2 |
| C-02 | Blueprint 05 §10 | ADR-009 | AppEvent omits subject/revision/sequence requirements and ordering scope | Accepted: required subject, per-subject sequence, conditional subjectRevision and atomic durable allocation; revise ADR-009 and Blueprint 05 |
| C-03 | Blueprint 05 §5 | Blueprint 05 §13.3 | `confirmBinding/splitBinding` vs `bindProviderModel/unbindProviderModel` | Accepted: bind/unbind are canonical; suggestNormalization remains advisory |
| C-04 | Blueprint 05 §4 / §13.2 | Blueprint 05 §13.2 | Duplicate Credential list/preview operations | **Pending:** not included in explicit acceptance set; editorial deduplication awaits confirmation |
| C-05 | Blueprint 05 §4 | Blueprint 05 §13.2 | Source previewDelete has no corresponding delete operation | Accepted: archive-only in this scope; rename impact preview to previewArchive; no hard delete |
| C-06 | Blueprint 05 §4 / §10 | Blueprint 05 §10 | `source.testConnection` but event `credential.connection_tested` | Accepted: auth/access test; Credential is subject, Source is context; retain one credential event |
| C-07 | Blueprint 05 §2 | Blueprint 05 §§4–9 | General revision principle vs operations whose signatures omit expectedRevision | Accepted principle; complete per-command matrix remains an implementation gate. `REVISION_CONFLICT` already exists in ADR-009 |
| C-08 | Blueprint 05 §2 / §11 | Security / Privacy requirements | Generic arbitrary error details and unknown JSON may leak sensitive data | Accepted policy; numeric bounds and full error-detail registry remain pending evidence-based specification |
| C-09 | Blueprint 05 §9 | ADR-009 | Cancellation status and boundary result not fully represented in OperationRef | Accepted: cancellation disposition acknowledges request handling, not rollback; final state via Query/event |
| C-10 | Blueprint 05 §10 | Event list | Event names are typed by list but envelope uses arbitrary string eventType | Accepted: closed discriminated union per contract version; unknown event safely ignored and re-query |

This register records the owner's accepted architecture directions but does not itself modify the frozen product design. Normative changes must follow the Design Change Proposal / ADR revision boundary recorded in `IPC-CONTRACT-DECISIONS.md`; this engineering inventory is not authority to edit Blueprint 05 or accepted ADRs.

## 7. Production Schema work order

Complete in this order:

1. **Normative change proposal:** translate accepted C-01–C-03 and C-05–C-10 into a scoped Blueprint 05 / ADR revision; C-04 remains pending.
2. **Envelope semantics:** resolve C-01, C-02, C-09 and C-10; define revision/sequence scope and error/result wire format.
3. **Shared primitives:** define Identifier, DateTime, Revision, Pagination, SafeJsonValue, AppError and Operation shapes.
4. **Domain DTOs and command/query pairs:** source/credential, catalog, routing, gateway settings and client management.
5. **Transactional file contracts:** DiffPreview, SyncReceipt, RestorePreview, Journal, Backup and reconciliation DTOs.
6. **Events and error variants:** define each payload and safe details per error code.
7. **Generation conformance:** generate Rust/TypeScript, runtime validate at both IPC boundaries, compile, strict type-check and verify deterministic output.
8. **Security review:** prove no DTO, event, log, error, trace or export contains Secret or raw Prompt/Response.
9. **ADR decision:** only after the entire production inventory is represented and CI passes, revise ADR-009 tool selection from Deferred.

The representative Spike remains under `contracts/spikes/adr-009/`. Production contracts must be created in a separate stable directory (e.g. `contracts/ipc/`) only after the work order above has been resolved. Do not move the spike fixture into production contracts.

## 8. Explicit non-goals of this inventory

- It does not implement IPC handlers, Gateway endpoints, database persistence or UI flows.
- It does not introduce new product behaviors or alter the frozen Preview scope.
- It does not adopt V2 DTOs, command names, table layouts or code as a source of truth.
- It does not claim real WorkBuddy / CodeBuddy compatibility.


## 9. C-01–C-10 design review record

The detailed proposed dispositions, rationale, traceability and human approval checklist are maintained in [IPC-CONTRACT-DECISIONS.md](IPC-CONTRACT-DECISIONS.md).

This review does **not** mark normative conflicts as resolved merely because a recommendation exists. Current disposition:

| ID | Review state |
|---|---|
| C-01 | Accepted; normative Blueprint update pending |
| C-02 | Accepted; ADR-009 + Blueprint update pending; replay guarantees not implied |
| C-03 | Accepted; normative Blueprint update pending |
| C-04 | Pending; editorial deduplication not yet authorized |
| C-05 | Accepted — archive; normative Blueprint update pending |
| C-06 | Accepted — auth; normative Blueprint update pending |
| C-07 | Accepted principle; command matrix remains open |
| C-08 | Accepted policy; numeric limits and complete detail registry remain open |
| C-09 | Accepted; normative Blueprint update pending |
| C-10 | Accepted; ADR-009 / Blueprint update pending |

Production schema generation remains blocked until the accepted normative change path is completed and all pending items / field-completeness exit criteria in the decision record are satisfied. The inventory remains an engineering gap register and does not supersede Blueprint 05 or ADR-009.
