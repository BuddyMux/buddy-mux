# V3 IPC Contract Inventory & Gap Register

> Status: **Engineering analysis and gap register — not a replacement for Blueprint 05 or ADR-009.**
> Baseline checked: `main` at `d5192fd` (`docs(ipc): add command-level mutation matrix (#32)`; PRs #21–#32 implementation baseline is included).
> Normative sources: `docs/blueprint/v3/05-api-ipc-contracts.md` and Accepted ADRs.
> Purpose: distinguish current normative/schema/runtime coverage and retain the remaining implementation gaps.

## 1. Review result

Blueprint 05 and ADR-009 contain the accepted cross-cutting C-01–C-10 directions, with explicitly unresolved sub-decisions still marked Pending/Deferred. Blueprint 05 now states the mutation, patch/null, pagination and Gateway-boundary rules, but it does not make the per-command field matrix complete. `contracts/v1/` has common, query, event and Operation schemas, and the checker covers structural/cross-file references plus the Operation error mapping. This is an incremental contract foundation, not a complete executable IPC contract: only Operation get/cancel have command DTO schemas and handlers; most Blueprint commands, field-complete request/response pairs, pagination/filter contracts and all runtime event delivery remain absent.

PR #30 adds capability-enrichment queries, settings and DTO shapes to Blueprint 05 and `queries.schema.json`; it does **not** implement external lookup, caching, persistence, Provider ingestion or handlers. The ADR-009 tool selection remains Deferred, production-wide Rust/TypeScript DTO generation is absent, and current UI Operation types are manually maintained with schema consistency tests.

The command-by-command C-07 mutation matrix is recorded in [IPC-COMMAND-MUTATION-MATRIX.md](IPC-COMMAND-MUTATION-MATRIX.md). It classifies all 76 Desktop IPC commands named in Blueprint 05, separates normative contract decisions from command-specific Pending items, runtime coverage and missing DTO/schema coverage, and leaves idempotency-key scope/storage/retention, C-04, C-08 numeric bounds, Source purge/retention and ADR-009 tooling unchanged.

Field-level Request / Response / Error DTO semantics are tracked in [IPC-DTO-CONTRACT-COMPLETENESS.md](IPC-DTO-CONTRACT-COMPLETENESS.md). It documents 21 schema-backed shared view/preview DTOs and 4 Operation command DTOs, classifies 2 commands as field-level Complete, 3 as Partial and 71 as Blocked by unresolved Pending decisions, and preserves all C-01–C-10 statuses.

### Inventory snapshot

| Area | Current status | Evidence / remaining gap |
|---|---|---|
| Common primitives | **Partial — schema present** | `common.schema.json` defines shared IDs, revisions, status, errors, result, OperationRef, cancellation disposition and event envelope base. SafeJsonValue is recursive, but numeric runtime resource bounds and full code-to-detail mapping are not complete. |
| Query DTOs | **Partial — schemas present** | `queries.schema.json` covers listed query views including capability fields and enrichment settings. Many have no corresponding command handler or backing domain/persistence. |
| Source / Credential | **Not implemented** | Blueprint inventory exists; no production command DTO pairs or handlers. |
| Catalog / Routing | **Partial — capability contract only; runtime not implemented** | Capability view/update/clear/settings command shapes are in Blueprint; only query/settings DTOs are in schema. No handlers, provider ingest or capability store. Other catalog/routing operations have no handlers. |
| Gateway / Clients / Activity | **Not implemented** | Blueprint surface only; no production handlers/runtime flows. Keep Gateway HTTP distinct from desktop IPC. |
| Operations | **Partial — implemented vertical slice** | `get` / `cancel` have schema, Rust Tauri handlers and Vue adapter/tests. `list`, paging/filter and `getResult` are not implemented. |
| Events | **Partial — schema only** | `events.schema.json` has a closed v1 union and subject/sequence envelope. Payloads are empty invalidation hints; no publisher, transport, subscriber or UI reducer. Operation outbox persistence is not delivery/replay. |
| Errors | **Partial — Operation mapping implemented** | Shared AppError schema exists; the currently reachable Operation error mapping is checked. The full Blueprint code-to-details/retryability registry is not implemented. |

The inventory describes contract coverage separately from runtime implementation; a schema or normative signature is not evidence that its product behavior exists.

## 2. Shared schema coverage and remaining semantics

| Concept | Current status | Remaining work |
|---|---|---|
| `Id`, `IsoDateTime`, `Revision` | **Schema present** in `common.schema.json` | Identifier format/maximum length and some exact cross-layer constraints remain open. |
| `OperationStatus` | **Schema + Tauri wire enum present** | Public status includes `cancelling`; keep wire enum independent from Domain. |
| `AppError` / details | **Shared schema present; Operation mapping checked** | Complete per-code detail/retryability mappings for non-Operation commands. |
| `Result<T>` / OperationRef / cancellation disposition | **Shared schema present** | Operation get/cancel are the only wired consumers. |
| `SafeJsonValue` | **Recursive schema present** | Runtime depth/size bounds remain deferred; schema alone does not enforce resource budgets. |
| Pagination / cursor | **Not complete** | Stable ordering, tie-breaker, filter binding and limits remain to be specified for list queries. |
| Patch missing/null/default behavior | **Partial / open** | Specify per command before implementing remaining DTOs; do not infer from a shorthand Blueprint signature. |

## 3. Operation inventory

### 3.1 Source and Credential

**Source**
- `source.create`
- `source.update`
- `source.list`
- `source.testConnection`
- `source.get` (added in Review Revision 1.1)
- `source.archive` (added in Review Revision 1.1)
- `source.previewArchive` (canonical name in Blueprint 05; no Source handler is implemented)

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
- `credential.list`, `credential.previewDisable` and `credential.previewDelete` appear in both the initial section and Review Revision 1.1. Whether to consolidate these repeated entries remains pending explicit user confirmation; this observation does not authorize deduplication or change the operation inventory.
- **Accepted C-05:** Source removal in this scope is archive. Do not add `source.delete` / `source.confirmDelete`; if impact preview is needed, use `source.previewArchive`. Archive must not cascade-delete credentials, model bindings or historical records. Permanent purge/retention policy remains out of scope.
- `credential.create.secretInput` is a write-only input. No ordinary response or query may echo it. The one-time local Gateway credential flow also needs a separate, explicitly one-time reveal DTO; it must not be conflated with upstream Credential secrets.
- `credential.testModelAccess` requires fee consent and a long-running Operation. Its request must preserve the notice version and confirmation fact for audit without storing Prompt/Response or Secret.

### 3.2 Catalog

Current Blueprint 05 names `catalog.createUnifiedModel`, `catalog.createManualProviderModel`, `catalog.listModels`, `catalog.getModel`, `catalog.listProviderModels`, `catalog.getCredentialAccess`, `catalog.getCapabilities`, capability override/settings commands, normalization suggestions, binding mutations and Unified Model updates.

**Accepted and normative in Blueprint 05:** canonical mutations are `catalog.bindProviderModel` and `catalog.unbindProviderModel`; `catalog.suggestNormalization` remains advisory. Capability query/settings DTO schemas exist, but all Catalog handlers and capability persistence/enrichment runtime are absent.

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
- `catalog.provider_model_updated`
- `catalog.unified_model_updated`
- `catalog.model_binding_updated`
- `routing.revision_published`
- `gateway.status_changed`
- `gateway.request_completed`
- `client.target_detected`
- `client.sync_progress`
- `client.sync_completed`

The normative Blueprint/ADR and `contracts/v1/events.schema.json` define a v1 closed event union with `eventId`, `occurredAt`, required `subject`, per-subject `sequence`, conditional `subjectRevision`, optional `operationId` and event-specific payload shape. Current schema payload objects are empty invalidation hints; no runtime event path exists.

**Accepted C-02 / C-10 envelope direction:**
- Every event has a required `{ type, id }` subject and positive monotonic sequence within that subject's stream.
- `subjectRevision` is present only when the subject is a revisioned aggregate. `operation.updated` uses Operation as its subject; `operationId` is optional correlation/reference data for events about another subject.
- `eventId` is globally unique for deduplication; timestamps are diagnostic only and never define order.
- Consumers reject stale sequence values and query the authoritative subject/Operation on gaps or conflicting revision facts. Query remains authoritative.
- Sequence allocation must be durable across process restarts and atomic with the state transition/outbox record. This does not approve durable replay or cross-process delivery guarantees.
- Event types form a closed discriminated union per contract version. Unknown types are safely ignored and cause re-query/resynchronization; semantic breaks require a versioned contract change.

**Accepted C-06 — auth semantics:** `source.testConnection(sourceId, credentialId)` tests authentication/access using the specified Credential. Keep `credential.connection_tested` as the single result event with Credential as subject and Source as contextual reference. Do not emit a `source.connection_tested` alias. The contract must state that endpoint-only reachability is not what this operation promises.

No event may include Secret, Authorization headers, full Prompt/Response, or unredacted target paths.

## 5. Error contract coverage and remaining work

`contracts/v1/common.schema.json` includes the current Blueprint AppError code set, closed detail variants and recursive `SafeJsonValue`. The Operation path maps all currently reachable service/store errors to stable codes and `scripts/check-operation-error-contract.mjs` checks the mapping. This does not provide code-specific mappings for the unimplemented Source/Credential/Catalog/Routing/Gateway/Client/Activity commands.

Remaining: complete per-code retryability/detail mapping as handlers are introduced; enforce SafeJsonValue runtime resource bounds after evidence-based review; preserve redaction of raw headers, bodies, secrets, Rust Debug text, private paths and Prompt/Response.

## 6. Cross-document decision and implementation status

PR #21 and this normative-closure change record the accepted C-01–C-10 directions in Blueprint 05 / ADR-009. The remaining work is split between implementation coverage and explicitly open sub-decisions; the latter must not be silently completed by schema authors or runtime implementers.

| ID | Decision status | Implementation / remaining gap |
|---|---|---|
| C-01 | **Normative implemented** | Public status includes `cancelling`; Operation wire DTO is separate from Domain enum. |
| C-02 | **Normative implemented; partial runtime** | Required subject, per-subject sequence and atomic durable Operation state/sequence/outbox are specified and implemented for Operation only. No other aggregate persistence/outbox, delivery or replay. |
| C-03 | **Normative implemented; runtime absent** | Canonical bind/unbind names are in Blueprint; Catalog handlers absent. |
| C-04 | **Decision pending** | Repeated Credential entries have been identified; editorial deduplication awaits explicit user confirmation. No operation semantics or inventory entries are changed. |
| C-05 | **Normative implemented; runtime absent** | Archive-only Source lifecycle and preview naming are in Blueprint; Source handlers absent. Permanent purge/retention remains undecided. |
| C-06 | **Normative implemented; runtime absent** | Credential authentication/access test semantics and event subject are specified; no connection-test handler/event delivery. |
| C-07 | **Cross-cutting rule normative; matrix Pending** | Blueprint/ADR distinguish expectedRevision, idempotencyKey and operationId, require all affected revisions or a bound preview token, and define Apply revalidation. Exact command-by-command aggregate targets, key scope/storage/retention and preview-token fields remain Pending. |
| C-08 | **Policy normative; schema/runtime partial; bounds Pending** | Closed details, recursive SafeJsonValue and reject-not-truncate policy are defined; Operation error mapping is checked. Full code-specific mappings and evidence-based numeric resource limits remain incomplete/deferred. |
| C-09 | **Normative + Operation command implemented** | Cancel disposition and authoritative query semantics are implemented for `operations.cancel`; no executor or `getResult`. |
| C-10 | **Normative/schema implemented; consumer absent** | Closed v1 event schema exists. No runtime dispatcher/subscriber or unknown-event recovery path is implemented. |

These decisions are normative in the Blueprint/ADR; this document records evidence and implementation gaps and does not amend product behavior.

## 7. Remaining engineering work order

1. Complete DTO/handler coverage for Blueprint commands beyond `operations.get` / `operations.cancel`, prioritizing a bounded feature slice rather than claiming all v1 surfaces.
2. Resolve the command-specific C-07 items left Pending by [IPC-COMMAND-MUTATION-MATRIX.md](IPC-COMMAND-MUTATION-MATRIX.md): concrete aggregate revision field names, multi-aggregate token payloads, and idempotency key scope/storage/retention.
3. Resolve the field-level Request / Response / Error DTO blockers listed in [IPC-DTO-CONTRACT-COMPLETENESS.md](IPC-DTO-CONTRACT-COMPLETENESS.md): pagination/filter fields and bounds, missing/null/default/unknown-field semantics, confirmation-token shapes, and per-code `AppErrorDetails` allowlists.
4. Implement capability enrichment runtime: approved external source adapters, normalized-name matching, cache refresh, provenance storage, Provider declaration merge, field overrides and settings. Preserve the ADR-010/model-name privacy and user-disable boundaries; no inference probe calls.
5. Implement Operation list/result and a worker/execution path only when the executor lifecycle and persistence requirements are defined.
6. Add event delivery/subscription and UI recovery only after delivery topology, replay/retention and failure behavior are decided. Existing persisted outbox is not a publisher.
7. Complete AppError mapping and evidence-based SafeJsonValue runtime bounds; do not promote candidate limits to accepted values without review.
8. Decide ADR-009 schema/tooling and production-wide generation/runtime validation strategy; until then, do not claim generated DTOs or full boundary validation.
9. Expand security and contract conformance tests to the runtime surface as it is added.

`contracts/v1/` is the existing production schema directory. Keep the ADR-009 representative Spike isolated under `contracts/spikes/adr-009/`; it is not the production schema source.

## 8. Explicit non-goals and authority

- This inventory is not a runtime feature implementation and does not imply unlisted handlers exist.
- It does not change accepted product behavior or amend Blueprint 05 / ADR-009.
- It does not adopt V2 DTOs or implementation details as a source of truth.
- It does not claim WorkBuddy / CodeBuddy compatibility or macOS package validation.
- Normative references: `docs/blueprint/v3/05-api-ipc-contracts.md`, Accepted ADRs. Engineering decision history is retained in [IPC-CONTRACT-DECISIONS.md](IPC-CONTRACT-DECISIONS.md) and the proposal/preflight files; their older baseline snapshots must not be mistaken for current repository state.
