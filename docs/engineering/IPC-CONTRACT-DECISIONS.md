# V3 IPC Contract C-01–C-10 — Design Review

> Status: **Proposed design; approval required before normative Blueprint / ADR changes.**
> Baseline: Frozen V3 Blueprint 1.2.2 and Accepted ADR-009 principles.
> This review does not supersede Blueprint 05 or ADR-009. Recommendations that complete or alter normative semantics remain proposals until explicitly approved.

## 1. Executive result

The ten findings are not all the same kind of issue:

- Editorial/documentation cleanup: C-04.
- Normative gaps with a recommended direction: C-01, C-02, C-03, C-05, C-06, C-07, C-08, C-09 and C-10.
- Production schema generation remains blocked until the approval items in §4 are accepted and the complete Command / Query / DTO / Event / Error inventory is field-complete.

No production schema, Rust/TypeScript DTO, Tauri command, Application service or dependency is introduced by this review.

## 2. Decision register

| ID | Proposed disposition | Recommendation | Approval |
|---|---|---|---|
| C-01 | Public operation lifecycle | Include cancelling in public OperationStatus; it is observable and already part of the Accepted ADR-009 lifecycle. | Required: Blueprint 05 §2 update |
| C-02 | Event ordering | Require an event subject and monotonic per-subject sequence; carry subject revision where the subject is revisioned; operation events use the Operation as subject. | Required: complete ADR-009 ordering semantics |
| C-03 | Catalog binding vocabulary | Use catalog.bindProviderModel / catalog.unbindProviderModel; keep suggestNormalization as a separate advisory operation. | Required: reconcile Blueprint 05 §§5 and 13.3 |
| C-04 | Duplicate Credential entries | Treat repeated credential.list, credential.previewDisable and credential.previewDelete mentions as duplicate documentation, not distinct operations. | No product approval; editorial cleanup only |
| C-05 | Source removal lifecycle | Do not invent hard delete. Prefer archive as the lifecycle mutation; if impact preview is required, rename source.previewDelete to source.previewArchive. | Required: product/design approval |
| C-06 | Connection-test event ownership | Align event subject with the tested resource. The current command accepts both sourceId and credentialId, so product meaning must decide Source-scoped or Credential-scoped. | Required: product/design approval |
| C-07 | Mutation concurrency and retries | Require expected revisions for every mutation of existing revisioned aggregates; use per-aggregate revision inputs for multi-aggregate commands. Add idempotency keys to retryable side-effecting commands. | Required: approve mutation matrix and stable conflict code |
| C-08 | Safe JSON and error details | Replace arbitrary error details with code-specific allowlisted variants. Bound intentionally dynamic JSON by depth, byte, collection and string limits. | Required: approve limits and error-detail registry |
| C-09 | Cancellation result | Make cancellation a command outcome, not a promise of rollback. Return whether cancellation was accepted, already requested, completed immediately, or too late. | Required: align Blueprint 05 §9 and C-01 |
| C-10 | Event type model | Use a closed discriminated union for each contract version. Unknown event types are ignored safely and trigger re-query/resynchronization. | Required: complete ADR-009 / Blueprint 05 event definition |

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

**Approval:** update Blueprint 05 §2 after explicit acceptance.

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

**Approval:** ADR-009 needs an explicit sequence scope and atomicity statement. Durable replay across processes is a separate architecture decision if required.

### C-03 — Canonical Catalog binding commands

**Evidence:** Blueprint 05 §5 names confirmBinding / splitBinding. Blueprint 05 §13.3 names bindProviderModel / unbindProviderModel and describes impact validation. Normalization suggestion is already a separate advisory step.

**Recommendation**
- catalog.suggestNormalization(providerModelIds): advisory operation; no mutation.
- catalog.bindProviderModel(providerModelId, unifiedModelId, expectedRevision): explicit binding mutation.
- catalog.unbindProviderModel(providerModelId, expectedRevision): explicit unbinding mutation.

This describes the persisted domain relation directly and permits a user to create a manual binding without first accepting an automated suggestion. Do not keep both command pairs as aliases. If confirming a suggestion is genuinely a distinct domain operation, define its separate semantics and preconditions first.

**Approval:** reconcile Blueprint 05 §§5 and 13.3.

### C-04 — Duplicate Credential operation entries

credential.list, credential.previewDisable and credential.previewDelete appear in both the main Source/Credential section and Review Revision 1.1.

**Disposition:** one operation each. The engineering inventory should list each once and treat the later section as supplemental semantics, not a second declaration. No behavior or API name changes.

**Approval:** none for inventory cleanup. Normative Blueprint edits still require the normal review.

### C-05 — Source archive versus preview-delete

**Evidence:** Blueprint 05 §13.2 adds source.archive(sourceId, expectedRevision) and source.previewDelete(sourceId), with a no-cascade rule. No corresponding Source delete/confirm command exists.

**Recommendation:** do not invent source.delete or source.confirmDelete. Prefer archive as the supported lifecycle operation. If users need an impact preview before archiving, name it source.previewArchive so Preview and Apply describe the same action.

Hard deletion remains deferred until retention, reference handling, audit and recovery semantics are decided.

**Approval required:** confirm whether Source is archive-only in Preview and whether previewDelete should be renamed. Until then, do not generate either as a production command.

### C-06 — Connection-test event ownership

**Evidence:** source.testConnection(sourceId, credentialId) starts an Operation, while the event inventory names credential.connection_tested. The command identifies both Source and Credential, so the documents do not prove which aggregate owns the result.

**Recommendation:** choose one canonical event based on product meaning:
- If the test establishes endpoint / driver connectivity independent of credential validity, use source.connection_tested with Source as subject and credential reference as context.
- If it tests authentication / access using a specific Credential, use credential.connection_tested with Credential as subject and Source as context.

Do not emit both aliases for one result; that complicates ordering, deduplication and UI state.

**Approval required:** clarify what “test connection” promises to the user before choosing the event name and subject.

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

**Error gap:** the current 23-code list lacks REVISION_CONFLICT. Add it only after approval, with safe details such as expected/current revision and subject identity.

**Approval:** approve this rule and command-by-command matrix before production schemas are authored.

### C-08 — Bounded SafeJsonValue and safe error details

**Recommendation:** do not expose Record<string, unknown> as a generic AppError escape hatch. Prefer a closed error-code union with code-specific detail objects. Unknown backend/provider error bodies map to stable codes and safe summaries. Exclude raw headers, response bodies, Rust Debug strings, secrets, full prompts/responses and sensitive filesystem paths.

Where dynamic JSON is genuinely needed (for example capability evidence), define a recursive JSON value type and enforce resource limits at runtime.

Candidate initial limits for review—not normative:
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

**Approval:** approve limits and the complete code-to-detail registry. Candidate limits must not be implemented as settled constraints without review.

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

**Approval:** align the public status set and cancel response in Blueprint 05 §9.

### C-10 — Closed event union and forward compatibility

**Recommendation:** use a closed discriminated union for event types defined by a particular contract version. Each eventType literal selects exactly one typed payload. Avoid eventType: string with unbounded payload: unknown in the public contract.

Forward compatibility:
- An older UI encountering an unknown event type does not crash or deserialize it as a known payload.
- It ignores the event and re-queries the relevant subject / Operation when possible.
- Additive event types arrive through a reviewed contract update.
- A payload semantic break requires a new versioned event contract; do not silently reinterpret an existing event name.
- Event delivery remains best-effort UI notification; Query is authoritative.

**Approval:** make the closed-union policy and unknown-event recovery behavior normative in Blueprint 05 / ADR-009.

## 4. Human approval checklist

The following decisions must be explicitly accepted before production contract source is created:

1. C-01: expose cancelling in public OperationStatus.
2. C-02: per-subject sequence scope, required event subject, revision semantics and atomic sequence allocation.
3. C-03: canonical Catalog bind/unbind command names.
4. C-05: Source archive-only lifecycle and preview naming.
5. C-06: semantic owner of connection-test events.
6. C-07: mutation revision / idempotency policy and REVISION_CONFLICT error.
7. C-08: SafeJsonValue limits and code-specific error-detail registry.
8. C-09: cancellation disposition contract.
9. C-10: closed event union and unknown-event recovery policy.

C-04 is documentation deduplication and does not require product approval.

If any item is rejected or changed, update this record and its traceability before editing frozen normative documents. A Design Change Proposal / ADR revision is required wherever the approved baseline changes.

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

Only then should production contract schemas and generated Rust / TypeScript DTOs be implemented. The ADR-009 Spike remains isolated under contracts/spikes/adr-009/; this review does not promote its tool choice from Deferred.
