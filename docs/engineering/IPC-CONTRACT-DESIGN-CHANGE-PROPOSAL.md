# Design Change Proposal — IPC Contract Decisions C-01–C-10

> Historical change-control proposal from the pre-PR #21 stage. Draft/pending statuses below do not describe current normative or runtime status; see [IPC-CONTRACT-INVENTORY.md](IPC-CONTRACT-INVENTORY.md) for the current baseline.

- **Status:** Draft for architecture review; not a normative contract.
- **Parent review:** [PR #16 — IPC contract gap review](https://github.com/BuddyMux/buddy-mux/pull/16)
- **Baseline:** Frozen V3 Blueprint 1.2.2; Accepted ADR-009 and ADR-010.
- **Scope:** Translate owner-accepted decisions into proposed, reviewable changes to Blueprint 05 and ADR-009.
- **Explicit exclusions:** No edits to Blueprint 05, ADR-009, ADR-010, production schemas, generated DTOs, runtime code, dependencies or workflows are authorized by this proposal.

## 1. Executive summary

The owner accepted C-01, C-02, C-03, C-05 (archive), C-07, C-08 (policy), C-09 and C-10; C-06 is accepted with authentication/access-test semantics and Credential event ownership.

This proposal maps those decisions to normative document sections, describes current and proposed semantics, classifies compatibility risks, and defines validation evidence required before a normative revision is accepted.

**C-04 remains pending** and is deliberately excluded from the proposed normative change set. C-08 numeric resource limits, the exhaustive C-07 command matrix, durable event replay/cross-process delivery guarantees, and permanent Source purge/retention semantics are also not decided here.

## 2. Authority and change-control boundary

### 2.1 Documents in scope

| Document | Current authority | Proposed treatment |
|---|---|---|
| `docs/blueprint/v3/05-api-ipc-contracts.md` | Frozen product/application contract baseline | Prepare a focused revision for the sections listed below after this proposal is reviewed. |
| `docs/blueprint/v3/adr/ADR-009-ipc-operations-and-event-consistency.md` | Accepted architecture principles; tooling remains Deferred | Revise only the decision-level semantics for event ordering/subject scope, idempotency distinction, cancellation acknowledgement and versioned event handling. Preserve the existing tool-selection deferral and Spike history. |
| `docs/blueprint/v3/adr/ADR-010-privacy-and-retention.md` | Accepted default minimization / privacy / retention policy | No change proposed. Blueprint error/evidence DTO constraints must conform to it. Reopen ADR-010 only if implementation evidence requires changing an existing privacy, redaction, retention or audit guarantee. |
| `docs/blueprint/v3/ADR-INDEX.md` | ADR catalogue and cross-ADR invariants | Update only if ADR-009 is materially revised; record the new revision/status without changing unrelated ADRs. |
| `docs/engineering/IPC-CONTRACT-DECISIONS.md` and `IPC-CONTRACT-INVENTORY.md` | Engineering review records, not normative authority | Remain traceability artifacts; update after normative changes are approved and merged. |

### 2.2 Required sequence

1. Review and accept this proposal, including compatibility classification and validation gates.
2. Resolve any outstanding design details explicitly called out as open below.
3. Prepare a separate normative change set: Blueprint 05 edits plus ADR-009 revision (and ADR Index update if needed).
4. Review the normative diff against Frozen Blueprint 1.2.2 and all affected ADRs.
5. Only after normative approval, implement production contracts and generated Rust / TypeScript DTOs with conformance tests.

This proposal itself does not unfreeze or amend Blueprint 1.2.2. No normative file should be edited in the same change that first seeks approval of this proposal.

## 3. Decision-to-document mapping

| Decision | Blueprint 05 target | ADR-009 target | ADR-010 |
|---|---|---|---|
| C-01 public `cancelling` | §2; §9; §10 Operation event payload reference | No lifecycle redesign; optionally clarify public/wire vs internal state boundary | None |
| C-02 subject and sequence | §10; §9; §13.2 Discovery event requirements | §事件顺序 | None |
| C-03 Catalog binding names | §5; §13.3 | None | None |
| C-05 Source archive | §4; §13.2 | None | None |
| C-06 authentication/access test | §4; §10 | §事件顺序 only for event subject/correlation rule | None |
| C-07 revision / idempotency | §1; command signatures in §§4–8; §11 | §Command / Query 分离 | None unless privacy/audit guarantees change |
| C-08 safe error details / bounded JSON | §2; §3 Capability Evidence DTO; §§10–11 | §错误, only to reinforce safe cross-IPC boundary | Conform to existing default minimization and redaction; no change proposed |
| C-09 cancellation disposition | §2 OperationRef; §9 | §长任务 | None |
| C-10 versioned closed event union | §10; §12 | §事件顺序 and §契约源 | None |

## 4. Proposed changes by decision

### C-01 — Expose `cancelling` in the public Operation wire status

**Current**
- Blueprint 05 §2 omits `cancelling` from `OperationStatus`.
- ADR-009's accepted long-task lifecycle already includes `cancelling`.
- The Domain Kernel explicitly treats its Rust enum as internal and leaves the public DTO representation to contract resolution.

**Proposed**
- Add `cancelling` to the public wire-level OperationStatus union.
- Keep the wire DTO independently specified; do not serialize or expose the Rust Domain enum directly.
- In §9, define that a cancellation request can move a running operation into `cancelling`; it does not promise rollback. The operation may still complete as succeeded, failed or needs_reconciliation when a work/effect boundary wins the race.
- Ensure `operation.updated` event payload and `operations.get` use the same public status vocabulary.

**Compatibility**
- Additive enum value, but potentially breaking for exhaustive client-side switches and validators. Treat as a compatibility review item, not automatically wire-safe.
- Before release, search all consumers and generated bindings; require a safe unknown-status fallback or a coordinated contract version change where clients are exhaustive.

**Validation**
- Rust and TypeScript accept all seven public statuses and reject invalid values.
- UI distinguishes running from cancelling.
- Race tests cover queued cancellation, running→cancelling→cancelled, and completion/failure/reconciliation winning after cancellation was requested.
- No test or DTO assumes the public type aliases the internal Domain enum.

### C-02 — Define event subject scope and per-subject sequence semantics

**Current**
- Blueprint 05 §10 makes `subject` optional and has no sequence or subject revision in `AppEvent<T>`.
- ADR-009 requires event ID, optional operation ID, subject revision, monotonic sequence and timestamp, but does not define sequence scope or the relationship between subject and Operation.
- Blueprint 05 §13.2 requires Discovery completion events to carry operation ID and sequence, without a common envelope rule.

**Proposed**
- Every event has a required subject identity `{ type, id }`.
- Sequence is a positive, monotonically increasing counter within that subject's event stream. It is not a global counter and is not interchangeable with a domain Revision.
- `subjectRevision` is present only when the subject is a revisioned aggregate. Revision represents aggregate state version; sequence orders emitted events for that subject. They need not increment together.
- `operation.updated` uses the Operation as its subject. Events about another subject may carry `operationId` as correlation/reference data; this does not replace the event subject.
- `eventId` is unique for deduplication; timestamp is diagnostic metadata, not an ordering key.
- Consumers deduplicate by event ID, ignore stale sequence values, and re-query authoritative state on a gap or conflicting revision fact. Query remains the final source of truth.
- Sequence allocation must survive process restart and be atomic with the corresponding state transition/outbox record. A process-local counter that resets while the subject persists is invalid.
- This decision does **not** imply durable event replay, cross-process delivery, delivery guarantees, or a retention/replay window. Those remain separate decisions.

**Proposed ADR-009 change**
- Expand §事件顺序 with sequence scope, subject semantics, Revision-vs-sequence distinction, atomic allocation requirement and recovery behavior.
- Clarify that event hints never replace Query.

**Compatibility**
- Required subject and sequence are breaking envelope changes for existing serialized events/consumers.
- If any event consumer already exists, use a versioned envelope/migration strategy; do not silently make a formerly optional field mandatory.
- Sequence scope changes ordering assumptions. Consumers must not compare sequence values across different subjects.

**Validation**
- Define a subject mapping for every currently named event in Blueprint 05 §10.
- Integration test two independent subjects whose sequences both start in their own stream and must not be compared globally.
- Restart test proves a subject's next sequence is greater than its persisted previous sequence.
- Transaction/failure-injection test proves state transition and sequence/outbox record cannot commit inconsistently.
- Tests cover duplicate event IDs, stale sequence, gap recovery, conflicting revision facts, and Operation-subject events.
- Verify that no test assumes durable replay or cross-process delivery unless separately approved.

### C-03 — Canonical Catalog binding command vocabulary

**Current**
- Blueprint 05 §5 names `catalog.confirmBinding` and `catalog.splitBinding`.
- Blueprint 05 §13.3 names `catalog.bindProviderModel` and `catalog.unbindProviderModel`.
- `catalog.suggestNormalization` is already a separate advisory query/action and must not mutate the binding implicitly.

**Proposed**
- Use `catalog.bindProviderModel(providerModelId, unifiedModelId, expectedRevision)` and `catalog.unbindProviderModel(providerModelId, expectedRevision)` as the canonical mutation names.
- Keep `catalog.suggestNormalization(providerModelIds)` advisory and non-mutating.
- Remove the competing confirm/split names from §5. Retain the impact validation and affected Route / Assignment reporting described in §13.3.

**Compatibility**
- Command rename is breaking if any caller uses the old names. No compatibility alias is proposed absent evidence of an existing consumer.
- If consumers exist, document a bounded deprecation/migration period rather than exposing two permanently ambiguous mutations.

**Validation**
- Search repository and generated artifacts for old command names.
- Contract tests prove suggestNormalization has no mutation side effect.
- Bind/unbind tests cover revision conflict, binding mismatch and impact reporting.
- Ensure only one canonical command pair exists in the normative inventory.

### C-05 — Source archive is the supported removal lifecycle in this scope

**Current**
- Blueprint 05 §13.2 declares `source.archive` and `source.previewDelete`, while no Source delete/confirm command exists.
- The same text prohibits cascading deletion where dependencies exist.

**Proposed**
- Keep `source.archive(sourceId, expectedRevision)` as the supported Source lifecycle mutation for this scope.
- Do not introduce `source.delete` or `source.confirmDelete`.
- If an impact preview is part of the user flow, rename `source.previewDelete` to `source.previewArchive` and make the preview describe archive effects.
- Archive must not cascade-delete Credential, Provider Model, binding or historical records.
- Permanent purge, retention duration, legal erasure and recovery semantics are not decided by this proposal.

**Compatibility**
- Renaming previewDelete to previewArchive is a breaking command rename if consumed.
- Archive-only narrows the apparent operation implied by the old preview name; verify there are no callers that interpret it as permanent deletion.

**Validation**
- Archive preserves dependent records and historical references.
- Archived Source cannot be used for new operations according to the Source lifecycle rules to be specified in the normative contract.
- Preview output accurately lists affected routes/assignments and does not claim permanent deletion.
- No hard-delete command is generated or exposed.

### C-06 — Source connection test means Credential authentication/access test

**Current**
- Blueprint 05 §4 defines `source.testConnection(sourceId, credentialId)`.
- Blueprint 05 §10 lists `credential.connection_tested`, but the event subject/payload is not defined.

**Proposed**
- Preserve the command name and its two identifiers, but define its semantics as testing authentication/access using the specified Credential against the Source.
- Emit one canonical result event: `credential.connection_tested`.
- Credential is the event subject; Source is contextual reference data in the payload.
- Do not add `source.connection_tested` as an alias.
- Explicitly state that endpoint-only reachability without Credential authentication is not the promise of this command. If that capability is later needed, it requires a separate command and event decision.

**Compatibility**
- Clarifying an ambiguous command's semantics can change user-visible meaning even if the signature is unchanged.
- Event subject becomes explicit and required under C-02; consumers must use Credential identity for ordering and state refresh.

**Validation**
- Tests prove the specified Credential is used and the result is attributed to that Credential.
- Event payload carries Source context without making Source the event subject.
- No duplicate Source alias event is emitted.
- Error and event payloads contain no Secret, Authorization header or raw provider response.

### C-07 — Separate concurrency, retry idempotency and long-task identity

**Current**
- Blueprint 05 §1 says mutations support `expected_revision` or similar optimistic concurrency.
- Individual mutation signatures across §§4–8 are inconsistent/incomplete.
- ADR-009 §Command / Query 分离 says dangerous commands use an idempotency key / operation ID, which can be read as conflating two distinct mechanisms.
- ADR-009 already defines the stable `REVISION_CONFLICT` code; Blueprint 05 §11's initial list does not include it.

**Proposed**
- `expectedRevision` protects against lost updates on an existing revisioned aggregate.
- `idempotencyKey` prevents duplicate execution when a side-effecting request is retried after timeout/transport loss. Define its scope as command + relevant subject/request identity; same key with same semantic request returns the original outcome; same key with a different semantic request is rejected.
- `operationId` identifies a long-running operation and supports status/result/cancellation queries. It is not a substitute for expectedRevision or idempotencyKey.
- Every mutation of an existing revisioned aggregate must carry its expected revision. A multi-aggregate mutation must validate each affected aggregate revision, or use a server-issued preview/confirmation token bound to all relevant revisions.
- Read-only Query commands do not require either concurrency token or idempotency key.
- Cancellation by operationId is naturally idempotent.
- Reconcile Blueprint 05 §11 with the already accepted `REVISION_CONFLICT` definition in ADR-009; do not create a differently named duplicate code.

**Proposed ADR-009 change**
- Clarify §Command / Query 分离 so the three identities/tokens are distinct.
- Keep the existing principle that retries must not duplicate file writes or consume one-time authorization more than once.
- Do not lock down idempotency retention duration, storage mechanism or global key format in this revision unless separately specified.

**Compatibility**
- Adding required expectedRevision or idempotencyKey fields changes command signatures and may break clients.
- Do not make fields mandatory in a single unversioned rollout if a consumer already exists; identify a migration/version strategy.
- Adding an error code to the Blueprint catalogue is additive but exhaustive error unions may still require coordinated client updates.

**Validation**
- Produce a command-by-command matrix for every mutation in §§4–8: aggregate(s) changed, revision inputs, parent/collection revision where relevant, idempotency requirement/scope, preview-token binding, and retry behavior.
- Concurrency tests prove stale revisions fail with `REVISION_CONFLICT` without overwriting.
- Retry tests prove same-key/same-request returns one outcome and same-key/different-request is rejected.
- Apply Sync / Restore tests revalidate preview fingerprint and all bound revisions before effects.
- Verify cancellation retry does not create a second operation or duplicate side effect.

### C-08 — Closed AppError details and bounded dynamic JSON

**Current**
- Blueprint 05 §2 allows `details?: Record<string, unknown>`.
- Blueprint 05 §3 CapabilityEvidenceView uses `value: unknown`.
- Blueprint 05 §11 lists stable error codes but does not define code-specific detail DTOs.
- ADR-009 §错误 and ADR-010 already prohibit exposing Rust Debug, Secrets, raw headers, Prompt/Response and unredacted paths in cross-IPC errors/diagnostics.

**Proposed**
- Replace unrestricted AppError details with a closed, code-specific allowlisted detail union/schema. Each error code defines permitted fields and safe value types.
- Introduce a recursively defined bounded JSON value only for fields whose domain meaning is intentionally dynamic (for example capability evidence). It must exclude non-JSON runtime values and be subject to explicit depth, encoded-size, object-property, array-item and string-length limits.
- Reject values exceeding limits; do not silently truncate or partially serialize them.
- Do not approve numeric limits in this proposal. Candidate values in the engineering review are not normative; gather representative payloads and diagnostics before proposing concrete bounds.
- Preserve ADR-010's minimization/redaction rules. Error details and capability evidence must not become a side channel for Secret, prompt, response, authorization header, raw provider body or sensitive filesystem paths.

**Proposed ADR-009 change**
- Clarify §错误 that details are code-specific and allowlisted, while intentionally dynamic evidence values are separately bounded.
- No ADR-010 revision is proposed unless the concrete DTO policy weakens or changes its accepted privacy guarantees.

**Compatibility**
- Narrowing arbitrary details to typed allowlists is breaking for clients that inspect undocumented keys.
- Dynamic JSON constraints may reject previously accepted payloads. Establish representative maxima and version/migration behavior before enforcement.

**Validation**
- Build a code-to-detail registry covering every error in the normative catalogue.
- Test Rust and TypeScript validators against the same valid/invalid corpus.
- Include boundary tests for depth, bytes, property count, array length and string length once numeric limits are approved.
- Verify over-limit payloads are rejected (not truncated).
- Use synthetic Secret, Header, Prompt/Response and path markers to prove they never appear in errors, events or diagnostics.
- Validate capability evidence payloads from representative drivers/providers before selecting limits.

### C-09 — Cancellation response acknowledges request handling, not rollback

**Current**
- Blueprint 05 §9 says cancellation response must report whether an operation has crossed the non-cancellable boundary, but does not define a stable response shape.
- ADR-009 and the Domain Kernel define cooperative cancellation and explicitly state that already-sent upstream requests or completed file replacement cannot be rolled back.

**Proposed**
- Treat cancel as an idempotent request against operationId.
- Define an explicit disposition vocabulary in the public response, distinguishing at least: cancelled immediately, cancellation requested/in progress, already cancelling, and already terminal/too late. Exact wire field/type names are to be finalized in the normative revision.
- The response describes handling of the request, not the final operation outcome and not a rollback guarantee.
- Final status/result is obtained from `operations.get` and/or the authoritative Operation event.
- Align OperationStatus with C-01, including public `cancelling`.

**Proposed ADR-009 change**
- Expand §长任务 to state the acknowledgement/final-outcome distinction and preserve cooperative cancellation semantics.

**Compatibility**
- A richer cancel response replaces an underspecified response and may require clients to handle a tagged result rather than a boolean.
- Cancellation races must be handled without assuming the acknowledgement is the terminal result.

**Validation**
- Test immediate queued cancellation, running cancellation request, repeated cancellation, already-terminal cancellation, and completion/failure/reconciliation racing with cancellation.
- Assert the cancel response never claims rollback or final success/failure unless that fact is already authoritative.
- Verify UI refreshes from Operation Query/event after acknowledgement.

### C-10 — Versioned closed event union and safe unknown-event handling

**Current**
- Blueprint 05 §10 has a finite list of event names but declares `eventType: string`.
- Blueprint 05 §12 says contracts are versioned and breaking field changes require a migration period.
- ADR-009 establishes the canonical contract source and says Rust/TypeScript DTOs must be generated or checked for consistency.

**Proposed**
- Define a closed discriminated union of event variants for each contract version. The discriminator is paired with a version identity; exact field names/versioning syntax are finalized in the normative revision.
- Each known event has a typed payload and a subject mapping consistent with C-02.
- Unknown event type or unsupported event version must not crash the event consumer or be cast into a known variant. Ignore the unknown event safely and trigger authoritative re-query/resynchronization for the affected context where possible.
- Semantic breaking changes require a new contract version and an explicit migration policy. Additive variants are still reviewed for compatibility with exhaustive consumers.
- Keep the ADR-009 tooling choice Deferred; this proposal does not select a schema generator or promote the Spike.

**Proposed ADR-009 change**
- Clarify §事件顺序 / §契约源 that event variants are closed per version, unknown versions/types are safely handled, and semantic breaks are versioned.
- Preserve the existing canonical-contract-source and conformance-test requirements.

**Compatibility**
- Replacing arbitrary strings with a closed union is source-level breaking for consumers that relied on arbitrary event names.
- A closed union in generated code must coexist with runtime forward compatibility: unknown events are safely discarded/resynchronized, not deserialized as a known event.
- Version negotiation/rollout behavior must be explicit before production consumers are deployed.

**Validation**
- Schema rejects malformed known variants and invalid payloads.
- Runtime dispatcher safely ignores unknown event types and unsupported versions without crashing.
- Unknown event handling triggers the specified re-query/resynchronization path.
- Rust and TypeScript generated types/validators agree on the same event corpus.
- Compatibility tests cover additive event variants and a breaking event-version transition.

## 5. Explicitly pending / excluded items

| Item | Status | Why it is not silently resolved here |
|---|---|---|
| C-04 duplicate Credential entries | **Pending owner decision** | Not included in the explicit acceptance set. It is editorial, but still needs explicit disposition before deduplication is represented as approved. |
| C-07 command-by-command matrix | **Required follow-up** | The principle is accepted; exact per-command revisions, parent aggregate rules, idempotency scope and preview binding must be inventoried. |
| C-08 numeric limits | **Pending evidence** | Candidate numbers are not accepted. Gather representative evidence and propose bounds with rationale. |
| C-02 durable replay / cross-process delivery | **Not decided** | Durable per-subject sequence allocation is accepted; event replay and delivery topology are separate requirements. |
| C-05 permanent purge / retention / erasure | **Not decided** | Archive is the supported action in this scope; hard purge needs separate product, privacy and recovery decisions. |
| Full DTO field completeness | **Required follow-up** | Required/optional/nullable/default/unknown-field semantics remain incomplete across the IPC inventory. |
| Version negotiation / migration mechanics | **Required follow-up** | Contract versions are required, but exact negotiation and rollout policy is not established by C-10 alone. |

## 6. Cross-cutting compatibility assessment

The changes are not uniformly additive:

- **Potentially breaking wire changes:** C-01 (new enum member), C-02 (required subject and sequence), C-03 (command renames), C-05 (preview rename), C-07 (new required mutation tokens), C-08 (narrowed error detail shape), C-09 (explicit cancel disposition), C-10 (versioned closed event union).
- **Semantics clarification with event attribution impact:** C-06.
- **No deployed consumer compatibility assumption is made here.** Before normative acceptance, inventory all actual Rust, TypeScript, UI, test and external IPC consumers. If none exist, record that evidence; otherwise propose a coordinated migration or version transition.

## 7. Normative revision checklist

### Blueprint 05
- [ ] §1: clarify concurrency and retry token principles.
- [ ] §2: public OperationStatus, AppError details, bounded JSON type.
- [ ] §3: CapabilityEvidence value type.
- [ ] §4: Source archive/preview naming and Credential authentication-test semantics.
- [ ] §5: canonical Catalog binding commands.
- [ ] §§4–8: complete C-07 mutation revision/idempotency matrix.
- [ ] §9: cancellation disposition and authoritative final state.
- [ ] §10: versioned typed event envelope, required subject, per-subject sequence, subject revision, event mappings.
- [ ] §11: code-specific error details and reconcile `REVISION_CONFLICT` with ADR-009.
- [ ] §12: event versioning / unknown-event behavior.
- [ ] §13.2: archive preview naming and Discovery event conformance.
- [ ] §13.3: canonical bind/unbind names.

### ADR-009
- [ ] §Command / Query 分离: distinguish expectedRevision, idempotencyKey and operationId.
- [ ] §长任务: clarify cancel acknowledgement versus final result; public wire status remains a separate DTO.
- [ ] §事件顺序: per-subject sequence, required subject, Revision distinction, atomic durable allocation, gap recovery and event subject/correlation semantics.
- [ ] §契约源 / event model: closed union per contract version and unknown-event resynchronization.
- [ ] §错误: code-specific safe details and bounded dynamic evidence; retain existing redaction guarantees.
- [ ] Preserve tool-selection Deferred status and historical Spike record.

### ADR-010 / ADR Index
- [ ] ADR-010: no change unless review demonstrates an actual change to accepted privacy/retention guarantees.
- [ ] ADR Index: update ADR-009 summary/status only if the ADR decision is materially revised.
- [ ] Cross-ADR invariants: check for conflict; do not duplicate or weaken ADR-010 requirements.

## 8. Acceptance and verification gates

This proposal is ready for normative drafting only when reviewers confirm:

1. The owner-approved decision set is represented accurately; C-04 remains pending.
2. The full event-to-subject mapping exists for all named event variants.
3. C-07 command matrix is complete.
4. C-08 payload evidence and candidate numeric limits have a documented rationale, or numeric enforcement is explicitly deferred from the first production contract.
5. Existing consumer inventory and compatibility/migration plan are documented.
6. Sequence persistence and atomic state/outbox allocation design is feasible within the chosen persistence architecture.
7. No proposed detail weakens ADR-010's privacy, redaction, retention or audit protections.
8. The resulting Blueprint / ADR diff is reviewed as a separate normative change set.

After normative acceptance, conformance tests must cover Rust and TypeScript serialization/validation, event ordering and recovery, cancellation races, revision conflicts, idempotent retries, safe error redaction and version compatibility.

## 9. Traceability

- Owner decision record: [IPC-CONTRACT-DECISIONS.md](IPC-CONTRACT-DECISIONS.md) on the parent review branch.
- Engineering inventory: [IPC-CONTRACT-INVENTORY.md](IPC-CONTRACT-INVENTORY.md) on the parent review branch.
- Normative baseline: [Blueprint 05](../blueprint/v3/05-api-ipc-contracts.md), [ADR-009](../blueprint/v3/adr/ADR-009-ipc-operations-and-event-consistency.md), [ADR-010](../blueprint/v3/adr/ADR-010-privacy-and-retention.md).
- Domain lifecycle reference: [DOMAIN-KERNEL.md](DOMAIN-KERNEL.md).

---

**Non-normative notice:** This document is a Design Change Proposal for review. It does not supersede, amend or authorize implementation against Frozen Blueprint 1.2.2, ADR-009 or ADR-010.