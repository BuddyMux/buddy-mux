# V3 IPC Contract C-01–C-10 — Design Review

> Historical decision record from the pre-PR #21 review stage. Its C-04 and normative-change statuses describe that point in the process, not the current repository baseline; see [IPC-CONTRACT-INVENTORY.md](IPC-CONTRACT-INVENTORY.md) for current contract and implementation coverage.
>
> Status: **Architecture decisions recorded; normative Blueprint / ADR updates are a separate controlled change.**
> Baseline: Frozen V3 Blueprint 1.2.2 and Accepted ADR-009 principles.
> This review does not supersede Blueprint 05 or ADR-009. Recommendations that complete or alter normative semantics remain proposals until explicitly approved.

## 1. Executive result

The owner has accepted C-01, C-02, C-03, C-05 (archive), C-07, C-08, C-09 and C-10. C-06 is decided as an authentication/access test scoped to Credential. C-04 remains pending because it was not included in the explicit acceptance set.

These are accepted architecture directions, not permission to edit frozen normative documents in this PR. The accepted decisions must first be translated into a scoped Design Change Proposal / ADR revision and Blueprint 05 update, reviewed against the frozen 1.2.2 baseline. C-08's policy is accepted, but its numeric resource limits remain provisional pending evidence-based validation.

Production schema generation remains blocked until the normative change set, remaining open items and complete Command / Query / DTO / Event / Error inventory are resolved. This PR remains documentation-only; no production schema, Rust/TypeScript DTO, Tauri command, Application service or dependency is introduced.

## 2. Decision register

| ID | Recorded decision | Status | Normative follow-up |
|---|---|---|---|
| C-01 | Public OperationStatus includes `cancelling`; wire type remains independent from the Rust Domain enum. | **Accepted** | Blueprint 05 §2 |
| C-02 | Required event subject; positive monotonic per-subject sequence; subjectRevision only for revisioned subjects; Operation is subject of operation.updated; eventId deduplicates; query on gaps/conflicts; sequence allocation durable and atomic with state/outbox write. | **Accepted** | ADR-009 ordering semantics and Blueprint 05 §10 |
| C-03 | Canonical commands are `catalog.bindProviderModel` / `catalog.unbindProviderModel`; `catalog.suggestNormalization` remains advisory and separate. | **Accepted** | Blueprint 05 §§5 and 13.3 |
| C-04 | Duplicate Credential operation mentions are editorial duplicates, not separate operations. | **Pending** | No behavior change; confirm and deduplicate during Blueprint reconciliation |
| C-05 | Source lifecycle is archive-first/archive-only for this scope; no Source hard-delete command. If impact preview is retained, rename it `source.previewArchive`. Do not cascade-delete credentials, models or history. | **Accepted — archive** | Blueprint 05 §§4 and 13.2 |
| C-06 | `source.testConnection(sourceId, credentialId)` is understood as testing authentication/access using the specified Credential. Result event is `credential.connection_tested`, Credential is subject, Source is contextual reference; do not emit a second Source alias. | **Accepted — auth** | Blueprint 05 §§4 and 10; clarify command and event payload |
| C-07 | Separate expectedRevision (concurrency), idempotencyKey (duplicate submission) and operationId (long-running identity). Existing revisioned aggregates require expected revisions; multi-aggregate mutations bind every affected revision or a server-issued preview token. | **Accepted** | Blueprint mutation matrix and error catalog; ADR-009 already defines `REVISION_CONFLICT` |
| C-08 | AppError details are closed/code-specific and allowlisted; intentionally dynamic JSON (e.g. capability evidence) is bounded and validated; reject over-limit values, do not silently truncate. | **Accepted — policy** | Blueprint 05 §§2 and 11; ADR-010 privacy alignment. Numeric limits remain provisional pending payload evidence |
| C-09 | Cancellation is an idempotent request with an explicit disposition, not a rollback promise; final state is authoritative through Query/event. | **Accepted** | Blueprint 05 §9; align public status with C-01 |
| C-10 | Closed discriminated event union per contract version; unknown event types are safely ignored and trigger re-query/resynchronization; semantic breaks require versioned contract change. | **Accepted** | Blueprint 05 §§10 and 12; ADR-009 |

## 3. Detailed recommendations

### C-01 — Public OperationStatus includes cancelling

**Evidence:** Blueprint 05 §2 omits cancelling. Accepted ADR-009 includes queued / running / cancelling / succeeded / failed / cancelled / needs_reconciliation. The Domain Kernel implements cancelling internally and explicitly leaves public exposure to C-01.

**Recommendation:** expose cancelling in the public Operation DTO. It is observable: cancellation has been requested, but cooperative work may still finish, fail or require reconciliation. Hiding it prevents the UI from distinguishing an ordinary running operation from a cancellation request in progress.

This does not expose the Rust enum directly. IPC remains an independently defined wire type.

**Required semantics**
- queued → cancelled may complete immediately.
- running → cancelling records the request; it does not imply rollback.
- cancelling may still become succeeded, failed or needs_reconciliation if completion / side-effect boundaries win the race.
- Terminal states cannot be reopened.

**Proposed wire set:** queued | running | cancelling | succeeded | failed | cancelled | needs_reconciliation.

**Decision:** accepted. Record the public wire-state change in the controlled Blueprint 05 revision; do not expose the internal Rust enum as the wire contract.

### C-02 — Event envelope ordering and sequence scope

**Evidence:** ADR-009 requires event_id, operation_id when applicable, subject_revision, monotonic sequence and timestamp. Blueprint 05 §10 currently omits revision and sequence and makes subject optional.

**Recommendation:** use a per-subject ordered event stream, not a global process-wide counter.

- Every event has a required subject { type, id }.
- Every event has a positive sequence, monotonic within that subject stream.
- subjectRevision is present when the subject is a revisioned aggregate; do not fabricate it for non-revisioned subjects.
- For operation.updated, the Operation itself is the subject; its subject revision and sequence govern stale-event rejection.
- operationId is an optional correlation/reference field for events whose subject is not the Operation.
- eventId is globally unique for deduplication, not ordering.
- occurredAt is diagnostic metadata and never determines event order.

**Consumer rules**
1. Deduplicate by eventId.
2. Reject an event whose subject sequence is not newer than the last accepted sequence for that subject.
3. If a sequence gap is observed, or sequence/revision facts conflict, query the authoritative subject / Operation snapshot.
4. Events are hints; Query results remain the source of final state.
5. After application restart, rehydrate by Query; do not assume an in-memory sequence checkpoint is durable.

The publisher must allocate sequence atomically with the state transition / outbox record. A process-local counter that resets while a subject remains persisted is not acceptable.

**Decision:** accepted. ADR-009 must state the per-subject scope and atomic allocation rule. This does not by itself approve durable event replay or cross-process event delivery; those remain separate decisions if product requirements arise.

### C-03 — Canonical Catalog binding commands

**Evidence:** Blueprint 05 §5 names confirmBinding / splitBinding. Blueprint 05 §13.3 names bindProviderModel / unbindProviderModel and describes impact validation. Normalization suggestion is already a separate advisory step.

**Recommendation**
- catalog.suggestNormalization(providerModelIds): advisory operation; no mutation.
- catalog.bindProviderModel(providerModelId, unifiedModelId, expectedRevision): explicit binding mutation.
- catalog.unbindProviderModel(providerModelId, expectedRevision): explicit unbinding mutation.

This describes the persisted domain relation directly and permits a user to create a manual binding without first accepting an automated suggestion. Do not keep both command pairs as aliases. If confirming a suggestion is genuinely a distinct domain operation, define its separate semantics and preconditions first.

**Decision:** accepted. Reconcile Blueprint 05 §§5 and 13.3 to one canonical command pair.

### C-04 — Duplicate Credential operation entries

credential.list, credential.previewDisable and credential.previewDelete appear in both the main Source/Credential section and Review Revision 1.1.

**Disposition:** one operation each. The engineering inventory should list each once and treat the later section as supplemental semantics, not a second declaration. No behavior or API name changes.

**Status:** pending in this decision record because C-04 was not included in the explicit acceptance set. It is editorial only and can be accepted independently; do not treat it as a product behavior change.

### C-05 — Source archive versus preview-delete

**Evidence:** Blueprint 05 §13.2 adds source.archive(sourceId, expectedRevision) and source.previewDelete(sourceId), with a no-cascade rule. No corresponding Source delete/confirm command exists.

**Recommendation:** do not invent source.delete or source.confirmDelete. Prefer archive as the supported lifecycle operation. If users need an impact preview before archiving, name it source.previewArchive so Preview and Apply describe the same action.

Hard deletion remains deferred until retention, reference handling, audit and recovery semantics are decided.

**Decision:** accepted — archive. The supported Source lifecycle mutation is archive; no hard-delete command is in scope. If an impact preview is part of the user flow, it must be named `source.previewArchive` and describe archive impact, not deletion. Do not cascade-delete Credential, Provider Model, binding or historical records. This is a scope decision, not a complete retention/purge policy.

### C-06 — Connection-test event ownership

**Evidence:** source.testConnection(sourceId, credentialId) starts an Operation, while the event inventory names credential.connection_tested. The command identifies both Source and Credential, so the documents do not prove which aggregate owns the result.

**Recommendation:** choose one canonical event based on product meaning:
- If the test establishes endpoint / driver connectivity independent of credential validity, use source.connection_tested with Source as subject and credential reference as context.
- If it tests authentication / access using a specific Credential, use credential.connection_tested with Credential as subject and Source as context.

Do not emit both aliases for one result; that complicates ordering, deduplication and UI state.

**Decision:** accepted — auth. The specified Credential is the subject of the result; Source is contextual information. Keep the canonical event `credential.connection_tested`; do not add `source.connection_tested` as an alias. The contract must make clear that the command tests authentication/access for that Credential, not endpoint-only reachability.

### C-07 — Complete mutation revision and idempotency matrix

**Rule proposal**
1. Every mutation of an existing revisioned aggregate carries that aggregate's expectedRevision.
2. A command mutating multiple independently revisioned aggregates carries an expected revision for each affected aggregate, or a server-issued preview/confirmation token bound to those revisions. One ambiguous revision field is insufficient.
3. Creation of a new aggregate does not require a revision for the object that does not yet exist. If creation changes a parent aggregate, the parent revision is required.
4. Revision mismatch returns a stable REVISION_CONFLICT error. The command does not silently overwrite or auto-retry against a new revision.
5. Side-effecting commands that may be retried after timeout / transport loss accept an idempotency key scoped to command and subject. Same key + same semantic request returns the original outcome; same key + different request is rejected.
6. Idempotency does not replace optimistic concurrency. Apply / Restore still revalidate target fingerprints and expected revisions.
7. Cancellation is keyed by operationId; repeated cancellation is idempotent as specified by ADR-009 / Domain Kernel.

**Mutation surface requiring explicit fields**

| Area | Mutations requiring revision / idempotency review |
|---|---|
| Source | source.update, source.archive; create only if it mutates a parent |
| Credential | credential.update, credential.rotateSecret, credential.setEnabled, credential.delete |
| Catalog | catalog.createUnifiedModel if it changes a shared collection revision; bindProviderModel, unbindProviderModel, updateUnifiedModel |
| Routing | createPolicy if uniqueness is guarded by a collection revision; add/remove/reorder candidate; update/publish/disable policy; first-use authorization bound to route/source/credential revisions |
| Gateway | updateSettings, rotateLocalCredential, and start/stop if concurrent requests can race |
| Clients | assignment upsert/remove, stop-managing, target confirmation, apply-sync, apply-restore, reconcile-sync |
| Operations | cancel by operation ID; operation creation needs request idempotency where retry could create duplicate work |
| Activity | export diagnostics if duplicate work/files are not naturally idempotent |

Read-only Queries do not carry expected revisions. Preview commands return the exact revisions / fingerprints they bind; Apply revalidates them.

**Error catalog correction:** ADR-009 already defines the stable `REVISION_CONFLICT` code. Do not present it as a newly invented code. Reconcile Blueprint 05's 23-code enumeration with ADR-009 and add the already-defined code to the Blueprint catalog if it is indeed omitted; specify safe, allowlisted details.

**Decision:** accepted as the cross-cutting rule. The command-by-command matrix remains an implementation deliverable: enumerate actual mutations, affected aggregates, expected revisions, idempotency scope and preview-token binding before production schemas are authored.

### C-08 — Bounded SafeJsonValue and safe error details

**Recommendation:** do not expose Record<string, unknown> as a generic AppError escape hatch. Prefer a closed error-code union with code-specific detail objects. Unknown backend/provider error bodies map to stable codes and safe summaries. Exclude raw headers, response bodies, Rust Debug strings, secrets, full prompts/responses and sensitive filesystem paths.

Where dynamic JSON is genuinely needed (for example capability evidence), define a recursive JSON value type and enforce resource limits at runtime.

Candidate initial limits for review—not approved or normative (C-08 acceptance does not ratify these numeric values):
- maximum nesting depth: 16;
- maximum serialized value size: 64 KiB;
- maximum object properties: 128;
- maximum array items: 256;
- maximum UTF-8 string size: 16 KiB.

Measure these against real capability payloads and diagnostics before approval. Reject over-limit values; do not silently truncate semantically meaningful values.

**Error detail policy**
- Every stable error code has an allowlisted detail schema.
- Detail values are typed, bounded and safe to display or log.
- UI localizes stable codes and safe parameters; arbitrary backend message text is not trusted UI copy.
- Correlation IDs are opaque references, not bearer credentials.
- Error mapping strips upstream headers, raw bodies, auth values and private paths.

**Decision:** accepted for the policy and separation above. The numeric limits and complete code-to-detail registry remain open sub-deliverables: inspect real capability/evidence payloads and diagnostics, document expected maxima, then propose limits for explicit review. Do not implement the candidate numbers as settled constraints.

### C-09 — Cancellation command outcome

**Evidence:** ADR-009 says cancellation is cooperative and does not roll back already-sent upstream work or completed file replacement. The Domain Kernel permits queued immediate cancellation and running → cancelling; a completion race can win.

**Recommendation:** operations.cancel(operationId) is an idempotent request that returns a cancellation disposition, not a promise that the Operation is cancelled.

Proposed values:
- cancelled_immediately — queued work was cancelled before execution.
- cancellation_requested — running work accepted cooperative cancellation; Operation becomes cancelling.
- already_cancelling — cancellation was already recorded.
- already_terminal — operation had already reached a terminal state; return or query the actual terminal snapshot.

If completion wins the race, authoritative state remains succeeded or failed; do not rewrite it to cancelled. If side effects are uncertain, use needs_reconciliation.

The cancel response acknowledges request handling. The caller obtains final outcome through operations.get / operations.getResult or the ordered Operation event stream.

**Decision:** accepted. Align the cancel response in Blueprint 05 §9 and the public status set with C-01.

### C-10 — Closed event union and forward compatibility

**Recommendation:** use a closed discriminated union for event types defined by a particular contract version. Each eventType literal selects exactly one typed payload. Avoid eventType: string with unbounded payload: unknown in the public contract.

Forward compatibility:
- An older UI encountering an unknown event type does not crash or deserialize it as a known payload.
- It ignores the event and re-queries the relevant subject / Operation when possible.
- Additive event types arrive through a reviewed contract update.
- A payload semantic break requires a new versioned event contract; do not silently reinterpret an existing event name.
- Event delivery remains best-effort UI notification; Query is authoritative.

**Decision:** accepted. Make the closed-union policy and unknown-event recovery behavior normative through the controlled Blueprint 05 / ADR-009 update.

## 4. Decision status and remaining gates

### Explicitly accepted

- C-01, C-02, C-03, C-05 (archive), C-07, C-08 (policy), C-09 and C-10.
- C-06: authentication/access test; Credential is the event subject.
- These approvals authorize preparation of normative change proposals, not direct edits to the frozen Blueprint / accepted ADR in this PR.

### Still pending / not implicitly accepted

- **C-04:** editorial deduplication of repeated Credential entries. It was not in the explicit acceptance set.
- **C-08 numeric limits:** depth/byte/property/array/string candidates are not approved. Validate against representative payloads and propose concrete values separately.
- **C-07 implementation matrix:** the principle is accepted; the exhaustive command-by-command mapping of affected aggregates, revisions, idempotency scope and preview-token binding remains to be completed.
- **C-02 delivery guarantees:** per-subject sequence durability and atomic allocation are accepted; durable replay, cross-process delivery and retention/replay windows are not thereby approved.
- **C-05 retention/purge:** archive is the supported lifecycle action in this scope; permanent purge, retention duration and recovery semantics remain outside this decision.
- Any additional unresolved fields, nullability, pagination, DTO payloads and error-detail schemas remain open until explicitly specified.

### Production contract gate

Do not create production schemas or generated Rust/TypeScript DTOs until:
1. Accepted decisions are reflected in a reviewed Design Change Proposal / appropriate ADR revision and Blueprint 05 revision.
2. C-04 and all open sub-deliverables above have an explicit disposition.
3. The complete Command / Query / DTO / Event / Error inventory is field-complete, including required / optional / nullable / default / unknown-field semantics.
4. Rust and TypeScript validation rules and conformance tests are specified.

## 5. Change boundary: Blueprint, ADR and engineering artifacts

This PR is an engineering decision record only. It must not directly rewrite the Frozen Blueprint 1.2.2 or accepted ADR-009/ADR-010.

| Artifact | Permitted change in this PR | Required path for normative change |
|---|---|---|
| `docs/engineering/IPC-CONTRACT-DECISIONS.md` | Record the owner's decisions, rationale, pending items and traceability. | This is not itself a normative contract. |
| `docs/engineering/IPC-CONTRACT-INVENTORY.md` | Update engineering status and identify exact inconsistencies; do not silently redefine behavior. | Keep aligned with approved normative revisions. |
| Blueprint 05 | No direct edits in this PR. | Submit a Design Change Proposal identifying exact sections, before/after semantics and compatibility impact; update the frozen baseline only after explicit review/acceptance. |
| ADR-009 | No direct edits in this PR. | Revise ADR-009 (or supersede with a new ADR where appropriate) for event ordering/atomicity, cancellation/event contract principles and any decision-level changes; preserve accepted rationale and record supersession history. |
| ADR-010 | No direct edits in this PR. | Only revise if the accepted error-detail / SafeJsonValue policy changes its security, privacy, retention or redaction guarantees; otherwise cite and conform to ADR-010 without changing it. |
| Production contracts / generated DTOs | Not authorized by this PR. | After normative revisions and remaining gates are complete, implement in the production contract directory with Rust/TypeScript parity tests. |

Boundary details:
- C-01/C-03/C-05/C-06/C-09/C-10 primarily require Blueprint 05 contract catalogue corrections.
- C-02 requires an ADR-009 revision for per-subject sequence scope, subject semantics and atomic allocation, plus matching Blueprint 05 envelope fields/consumer rules.
- C-07 requires Blueprint mutation signatures / error catalog reconciliation. ADR-009 already establishes optimistic concurrency and `REVISION_CONFLICT`; extend it only if the accepted idempotency scope or transactional guarantees materially change its decision.
- C-08 requires Blueprint safe-value/error DTO definitions. ADR-010 should be changed only if a security/privacy guarantee is being altered, not merely to duplicate schema details.
- Do not revise the Frozen Blueprint or accepted ADRs by treating this engineering review as automatic approval of every implementation detail.

## 5. Traceability

| Recommendation | Primary source | Related source |
|---|---|---|
| C-01 | Blueprint 05 §2 | ADR-009 long-running tasks; Domain Kernel lifecycle |
| C-02 | ADR-009 event ordering | Blueprint 05 §10; Domain Kernel revision semantics |
| C-03 | Blueprint 05 §§5, 13.3 | IPC Contract Inventory §3.2 |
| C-04 | Blueprint 05 §§4, 13.2 | IPC Contract Inventory §3.1 |
| C-05 | Blueprint 05 §13.2 | IPC Contract Inventory §3.1 |
| C-06 | Blueprint 05 §§4, 10 | ADR-009 event consistency principles |
| C-07 | ADR-009 Command / Query separation | Blueprint 05 §§1, 4–9, 13 |
| C-08 | ADR-009 errors | Blueprint 05 §§2, 11; ADR-010 privacy / retention |
| C-09 | ADR-009 long-running tasks | Blueprint 05 §9; Domain Kernel cancellation semantics |
| C-10 | ADR-009 event ordering | Blueprint 05 §§10, 12 |

## 6. Exit criteria for the next implementation gate

This review is ready for human architecture approval when:
- all ten findings have a recorded disposition;
- every proposed normative change is explicitly accepted, rejected or returned for revision;
- no unresolved naming or semantic conflict is silently encoded into a schema;
- the complete Blueprint 05 API inventory is mapped to request, response, event and error DTOs;
- every field has required / optional / nullable / default / unknown-field semantics;
- the approved revision / idempotency matrix and safe-detail registry are complete.

Only after the normative change path and remaining gates above are complete should production contract schemas and generated Rust / TypeScript DTOs be implemented. The ADR-009 Spike remains isolated under contracts/spikes/adr-009/; this review does not promote its tool choice from Deferred.
