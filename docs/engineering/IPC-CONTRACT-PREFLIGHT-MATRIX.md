# IPC Contract Preflight — Mutation, Event and Consumer Inventory

> Historical preflight snapshot from the pre-PR #21 stage. Repository findings below describe that point in time; see [IPC-CONTRACT-INVENTORY.md](IPC-CONTRACT-INVENTORY.md) for current contract and implementation coverage.
>
> Status: **Engineering preflight; non-normative and incomplete by design.**
> Baseline: Frozen V3 Blueprint 1.2.2, ADR-009, and the accepted decisions recorded in PR #16 / Design Change Proposal PR #17.
> Purpose: close evidence and inventory gates before drafting a normative Blueprint 05 / ADR-009 revision.
> This document does not amend the Blueprint or ADRs, approve unresolved details, or authorize production schemas / DTOs.

## 1. Result

This preflight turns the accepted cross-cutting rules into a command-level review matrix and tests whether the current repository can substantiate implementation assumptions.

Findings:

- The repository currently contains the pure Domain Kernel and empty Application / Ports / Infrastructure / Runtime skeletons, a Tauri shell, and the ADR-009 representative spike. It does not yet contain production IPC handlers, production contract schemas, event dispatchers, persistence adapters, or frontend event consumers.
- The repository scan found no deployed in-repository production IPC consumer. The owner has explicitly confirmed that the only IPC consumer in scope is the desktop UI developed with this application; no separately shipped external IPC consumer requires a compatibility migration. This is an owner-confirmed scope statement, not a claim that production handlers or UI event consumers already exist.
- C-07 can be mapped provisionally from the Blueprint command inventory. The owner accepted the recommended high-level aggregate-boundary model in this preflight; detailed ownership, collection revision, and idempotency mechanics remain proposals pending domain-model and implementation evidence.
- C-02's durable per-subject sequence requirement is architecturally clear, but its feasibility is not yet demonstrated: no persistence/outbox implementation or transaction boundary exists in the current skeleton.
- The owner has resolved the three previously ambiguous event families: Catalog events are split by concrete subject type; Gateway request completion is request-scoped; Client sync completion is Operation-scoped. Other event mappings retain their prior status.
- C-04 editorial deduplication was accepted by the owner; the normative drafting PR must apply it without changing command semantics. C-08 numeric limits remain unapproved. No production schema should be authored from this preflight alone.

## 2. Repository consumer and implementation scan

### Present

- `crates/domain`: EntityId, Revision, Operation lifecycle.
- `crates/application`, `crates/ports`, `crates/infrastructure`, `crates/runtime`: skeleton crates.
- `apps/desktop/src-tauri`: Tauri host shell.
- `apps/desktop/ui`: Vue shell.
- `contracts/spikes/adr-009/`: isolated representative schema/tool spike.

### Not present in the current main tree

- `contracts/ipc/` or `contracts/schemas/` production contract source.
- Production Rust / TypeScript IPC DTOs or generated bindings.
- Tauri command handlers for the Blueprint 05 command inventory.
- Production event envelope, event publisher, event subscriber, or UI event reducer.
- Operation repository, event sequence repository, transactional outbox, or SQLite persistence adapter.

### Compatibility conclusion

The repository scan did not identify an in-repository production consumer that needs a migration today. This does not establish that external integrations or local untracked consumers do not exist. Before normative approval, record an explicit owner confirmation that no separately shipped consumer must be migrated, or list those consumers and their rollout constraints.

## 3. C-07 — Provisional command-by-command mutation matrix

This matrix applies the accepted rules; it is not yet a final wire signature. “Revision target” identifies the state whose stale-write protection must be enforced. “Idempotency” means the command can be safely retried after timeout / transport loss without duplicating a side effect. Exact key fields, scope, retention and storage are intentionally not invented here.

| Area / command | Mutation / revision target | Idempotency assessment | Required validation / unresolved detail |
|---|---|---|---|
| `source.create` | Creates Source; no revision on the not-yet-existing Source. Collection/uniqueness guard only if the Source collection has a revision. | Required if retry could create duplicates. | Define uniqueness and whether a collection revision exists. |
| `source.update` | Source revision. | Required for retryable write transport. | Patch missing/null semantics remain open. |
| `source.archive` | Source revision. | Required; repeated archive must not create duplicate effects. | Define archived-state idempotent outcome. |
| `source.testConnection` | No user-authored aggregate mutation; captures Source + Credential revisions for the test. Operation aggregate is created. | Required to avoid duplicate tests / charges after retry. | C-06 fixes Credential as event subject; clarify captured revision snapshot. |
| `credential.create` | Creates Credential; parent Source revision only if adding a Credential changes a revisioned Source aggregate/collection. | Required; avoid duplicate credential records. | Secret input must never be part of an idempotency key or logs. |
| `credential.update` | Credential revision. | Required. | Metadata-only patch; Secret remains separate. |
| `credential.rotateSecret` | Credential revision. | Required; a retry must not rotate twice or return an unrelated outcome. | Define secret-write outcome recovery without echoing Secret. |
| `credential.setEnabled` | Credential revision; derived Route readiness may change. | Required. | Define whether a preview/impact token is required when enabling/disabling. |
| `credential.delete` | Credential revision; reference/impact confirmation token binds affected references and revisions. | Required. | Must revalidate impact token and references at apply time. |
| `credential.discoverModels` | No direct user-authored aggregate mutation specified; Discovery result updates Credential-scoped evidence and creates Operation. | Required to prevent duplicate upstream discovery work. | Capture Source/Credential revisions; stale completion must not overwrite newer evidence. |
| `credential.testModelAccess` | Credential access evidence / Operation; capture Credential, Source and ProviderModel revisions. | Required; avoid duplicate paid test requests. | Fee-consent version and idempotent single test outcome must be preserved. |
| `catalog.createUnifiedModel` | Creates UnifiedModel; collection revision only if catalog uniqueness is collection-scoped. | Required if retried creation can duplicate. | Decide catalog collection revision / uniqueness boundary. |
| `catalog.createManualProviderModel` | Creates ProviderModel; Source revision only if Source owns a revisioned provider-model collection. | Required. | Confirm aggregate ownership and duplicate upstream ID behavior. |
| `catalog.bindProviderModel` | ProviderModel binding revision and UnifiedModel revision if both are independently revisioned; otherwise one authoritative binding aggregate. | Required. | Define exact aggregate owner and all affected revisions. |
| `catalog.unbindProviderModel` | Same as bind: all affected revisioned aggregates. | Required. | Same ownership decision; return affected Route / Assignment impact. |
| `catalog.updateUnifiedModel` | UnifiedModel revision. | Required. | Alias uniqueness may require a catalog-level uniqueness guard. |
| `routing.createPolicy` | Creates RoutePolicy; public-model-ID uniqueness guard may be collection/index-level. | Required. | Define uniqueness serialization; no revision for the new policy itself. |
| `routing.addCandidate` | RoutePolicy revision; any separately revisioned ProviderModel / Credential references are validated as preconditions, not mutated. | Required. | Existing expected revision in Blueprint; check referenced entity revisions/freshness. |
| `routing.removeCandidate` | RoutePolicy revision. | Required. | Repeated removal outcome must be deterministic. |
| `routing.reorderCandidates` | RoutePolicy revision. | Required. | Full ordered candidate set must be validated against current revision. |
| `routing.updatePolicy` | RoutePolicy revision. | Required. | Patch semantics and immutable identity fields need definition. |
| `routing.authorizeFirstUse` | Creates one-time authorization bound to RoutePolicy, Source, Credential and Candidate revisions. | Required; one authorization must not be issued/consumed twice by retry. | ADR-003 / ADR-009 consumption boundary and fee consent must remain authoritative. |
| `routing.publishPolicy` | Validates RoutePolicy content revision; changes separate runtime publication revision/state. | Required. | Preserve Blueprint rule that publish does not increment content revision. |
| `routing.disablePolicy` | RoutePolicy revision and runtime state. | Required. | Define whether disable is synchronous or Operation-backed. |
| `gateway.start` / `gateway.stop` | Gateway desired/run-state aggregate, if persisted and revisioned. | Required to collapse duplicate start/stop requests. | Define state aggregate and race behavior; Operation identity is not a revision token. |
| `gateway.updateSettings` | Gateway settings revision. | Required. | Exact settings aggregate boundary. |
| `gateway.rotateLocalCredential` | Local Gateway credential revision / generation. | Required; retry must not create multiple active keys. | One-time reveal semantics must survive retry without re-exposing old plaintext. |
| `clients.upsertAssignment` | Assignment revision; target/collection revision if uniqueness or ordering is collection-scoped. | Required. | Define target ownership and uniqueness boundary. |
| `clients.removeAssignment` | Assignment revision and, if required, target collection revision. | Required. | Repeated removal outcome. |
| `clients.stopManaging` | Target-managed projection / target revision. | Required. | Confirmation must bind target identity and observed fingerprint. |
| `clients.confirmTarget` | Target identity / confirmation state revision if persisted. | Required if confirmation creates durable state. | Blueprint currently lacks explicit revision shape; define whether this is durable or ephemeral. |
| `clients.applySync` | Preview-bound Target revision + file fingerprint + configuration revisions; Journal/Receipt state. | Required; one Apply per Target and one semantic result per retry. | Preview token must bind all relevant revisions and fingerprints; revalidate before effects. |
| `clients.applyRestore` | Same as Apply Sync, plus Backup identity/fingerprint and current target fingerprint. | Required. | Revalidate preview and current target before write; uncertain effects go to reconciliation. |
| `clients.reconcileSync` | Journal / reconciliation record revision. | Required; repeated reconciliation must not duplicate writes or resolve uncertainty differently. | Define allowed explicit resolution transitions. |
| `operations.cancel` | Operation revision; cancellation request is idempotent. | Naturally idempotent by Operation ID. | Response disposition is request acknowledgement, not final state. |
| `activity.exportDiagnostics` | Creates export Operation and output artifact; no business aggregate mutation unless export history is revisioned. | Required to avoid duplicate exports after retry. | Define whether duplicate export requests may intentionally create separate artifacts. |

### C-07 rules to carry into normative drafting

1. Existing revisioned aggregates require an expected revision for mutation.
2. A multi-aggregate mutation must validate every affected aggregate revision, or consume a server-issued preview/confirmation token bound to all of them.
3. Creation does not require a revision for the object being created. Parent/collection revisions apply only where the domain model actually defines such a revision boundary.
4. `expectedRevision`, `idempotencyKey` and `operationId` are separate concepts.
5. `REVISION_CONFLICT` is already defined by ADR-009; add it to the Blueprint error catalogue rather than inventing a second code.
6. A preview token is not a generic substitute for revisions: its bound resource set, fingerprints, expiry and one-time/consumption semantics must be explicit.

### C-07 unresolved before final normative signatures

- The accepted high-level aggregate boundaries below still need validation against the eventual domain model and persistence implementation; do not treat every row as a finalized aggregate-root or wire-revision decision.
- Define whether Gateway run state/settings/key generation share one or multiple revisions.
- Define Target / Assignment / Journal revision ownership and collection-level uniqueness guards.
- Define idempotency key scope, semantic request fingerprint, conflict behavior, and retention horizon.
- Decide which commands are naturally idempotent and which must reject key reuse with a different semantic request.
- Complete the exact field matrix only after domain ownership and persistence boundaries are evidenced.

## 3A. C-07 — Accepted high-level aggregate-boundary model (non-normative)

The owner accepted the recommended boundary model as the working architecture baseline. This acceptance settles the high-level modeling direction for preflight purposes; it does **not** freeze every aggregate-root implementation choice, revision field, collection guard, or transaction boundary.

| Domain concept | Working boundary | Revision guidance | Status / qualification |
|---|---|---|---|
| Source | Independent aggregate | Own revision for mutable Source state | Accepted high-level boundary; detailed child/collection ownership remains evidence-driven. |
| Credential | Independent aggregate | Own revision for mutable Credential metadata/state | Accepted high-level boundary; Secret material remains separately protected. |
| ProviderModel | Distinct from UnifiedModel; independently addressable model entity | Revision if independently mutable | Working boundary; whether implemented as a formal aggregate root is not frozen. |
| UnifiedModel | Independent aggregate | Own revision | Accepted high-level boundary. |
| ModelBinding | Explicitly separate binding boundary between ProviderModel and UnifiedModel | Own revision if independently changed | Accepted modeling boundary; cross-aggregate atomicity and exact ownership remain to be specified. |
| RoutePolicy | Independent aggregate | Own content revision | Accepted high-level boundary; publication/runtime revision remains separate. |
| GatewaySettings | Desired configuration boundary | Own revision for mutable settings | Keep separate from runtime-observed state. |
| GatewayRuntime | Runtime state distinct from desired GatewaySettings | Track Active revision separately | Active / last-good / desired are distinct facts; no single shared revision is assumed. |
| ConfigTarget | Target identity/configuration boundary | Revision where persisted mutable target state exists | Working boundary; exact confirmation and fingerprint ownership remains open. |
| Client Route Assignment | Independently addressable assignment, or explicitly owned by a Target configuration aggregate | Revision at its actual owning boundary | Do not assume a separate aggregate root before the domain model proves it. |
| Operation | Independent lifecycle aggregate | Operation revision and per-subject sequence | Accepted lifecycle boundary; persistence/outbox feasibility remains unverified. |
| GatewayRequest | Request trace/record identity, not necessarily a mutable aggregate root | No domain revision required by default | Aligns with owner-confirmed request-scoped event subject. |

**Cross-cutting rules retained for later normative drafting**

- Distinct concepts stay distinct: ProviderModel, UnifiedModel and ModelBinding are not collapsed into a generic Catalog aggregate.
- Independently mutable persisted aggregates own their own revision; a mutation validates the revision of its actual owner.
- Multi-aggregate changes must validate every affected revision or use a server-issued preview/confirmation token bound to all relevant resources and fingerprints.
- expectedRevision, idempotencyKey, and operationId remain separate concepts.
- GatewaySettings revision is not GatewayRuntime Active revision. A request trace identity is not automatically a revisioned aggregate.
- This table is an accepted working model, not authorization to invent production DTOs or alter Frozen Blueprint / ADR text.

## 4. C-02 / C-10 — Named event subject mapping

The accepted rule requires every event to have a subject. The following table records owner-confirmed subject decisions where marked Owner-confirmed. It remains a non-normative mapping; exact event names, payload fields, envelope details, and delivery behavior still require normative review.

| Event | Proposed subject | Other references | Status / issue |
|---|---|---|---|
| `operation.updated` | Operation | Optional correlation context | Settled by accepted decision: Operation is subject; subjectRevision and sequence belong to Operation. |
| `credential.connection_tested` | Credential | Source as contextual reference; Operation ID as correlation | Settled by C-06: one Credential-scoped event. |
| `credential.discovery_progress` | Credential | Discovery Operation ID | Strong candidate; confirm that all progress payloads are attributable to one Credential. |
| `catalog.provider_model_updated` | ProviderModel | Related UnifiedModel / Source IDs as contextual references | Owner-confirmed split; concrete event name and subject are ProviderModel-scoped. |
| `catalog.unified_model_updated` | UnifiedModel | Related ProviderModel IDs as contextual references | Owner-confirmed split; concrete event name and subject are UnifiedModel-scoped. |
| `catalog.model_binding_updated` | ModelBinding | ProviderModel and UnifiedModel IDs as contextual references | Owner-confirmed split; binding changes have their own subject. |
| `routing.revision_published` | RoutePolicy | Runtime revision / publication Operation ID if applicable | Strong candidate; confirm RoutePolicy is the revisioned publication subject. |
| `gateway.status_changed` | Gateway singleton / Gateway state aggregate | Operation ID if start/stop is async | Requires an explicit stable subject identity for the singleton. |
| `gateway.request_completed` | GatewayRequest | RoutePolicy, Candidate, ProviderModel and Operation IDs as contextual references | Owner-confirmed request subject; request identity is the subject, not the Gateway singleton. It need not be a mutable aggregate root. |
| `client.target_detected` | Target / ConfigTarget | Installation ID and detection Operation ID | Strong candidate; confirm Target identity lifecycle and whether it is revisioned. |
| `client.sync_progress` | Operation (sync Operation) | Target ID as context | Recommended if progress is scoped to one Apply Operation; sequence then belongs to Operation. |
| `client.sync_completed` | Operation | Target ID and SyncReceipt ID as contextual references | Owner-confirmed Operation subject; completion belongs to the sync Operation lifecycle. |

### Event model implications

- Subject identity and subject revision are different: some subjects (for example a request trace or ephemeral detection result) may not be revisioned.
- Per-subject sequence still orders events for non-revisioned subjects; do not synthesize a domain Revision.
- Events with an Operation ID but a different subject must keep the actual subject and use Operation ID only for correlation.
- The three previously ambiguous event subjects are now owner-confirmed as shown above. Their closed-union payload definitions, exact naming compatibility, and field ownership remain for normative drafting.

## 5. C-02 — Sequence persistence feasibility

### Accepted invariant

For a persisted subject, allocating its next sequence must survive process restart and be atomic with the state transition / outbox record that causes the event. Query remains authoritative. This does not imply durable replay or cross-process delivery.

### Current evidence

The current main tree has no persistence adapter, transaction boundary, event publisher, or outbox. The pure Domain Kernel explicitly defers Operation persistence and event envelopes. Therefore the requirement is not yet implemented or experimentally proven.

### Feasibility condition for the later persistence design

The chosen Infrastructure transaction must atomically:

1. Load / lock the subject's current sequence state.
2. Apply the aggregate state transition and increment its revision when applicable.
3. Allocate the next per-subject sequence.
4. Persist the event/outbox record with stable event ID, subject, sequence and payload.
5. Commit all of the above together.

If any step fails, none of the state transition, sequence allocation or outbox insertion may partially commit. A publisher may deliver committed outbox records later, but this preflight does not decide replay, retention or cross-process delivery.

A restart test and failure-injection test are mandatory when the persistence adapter exists. Until then, record feasibility as **design constraint accepted; implementation feasibility unverified**.

## 6. Remaining owner decisions and evidence

| Item | Current state | Next required action |
|---|---|---|
| C-04 duplicate Credential entries | Accepted — editorial deduplication only | In the normative documentation revision, keep one authoritative Credential definition and replace duplicate text with a cross-reference; do not change command semantics, DTOs, events or runtime behavior. |
| C-07 aggregate boundaries | Owner accepted the recommended high-level boundary model; detailed ownership mechanics remain provisional | Validate per-aggregate revisions, collection guards and idempotency against the implemented domain/persistence model before final signatures. |
| C-08 numeric limits | Explicitly deferred from the first production contract; no numeric values approved | Keep bounded dynamic JSON, closed per-error detail allowlists and reject-over-limit semantics. Collect sanitized provider fixtures and measure payload sizes / nesting during implementation; propose numeric limits only when evidence and resource budgets exist. |
| C-02 event replay / cross-process delivery | Not decided | Keep outside this revision; no replay guarantee should be documented. |
| C-05 permanent purge / retention / erasure | Not decided | Keep outside this revision; archive-only scope does not define legal erasure or purge. |
| External IPC consumers | Owner-confirmed: only the desktop UI developed with this application consumes IPC | Re-open only if a separately shipped consumer is introduced; keep UI/Rust contract-version consistency in implementation tests. |
| ADR-009 tool selection | Deferred | Remains Deferred; this preflight does not promote the Spike toolchain. |

## 7. Gate recommendation

The repository is ready for a **normative drafting PR only after**:

- Apply the already accepted C-04 editorial deduplication in the normative documentation revision; no further owner decision is required.
- The owner-confirmed IPC consumer scope and the three event-subject decisions are recorded in this preflight.
- The accepted high-level aggregate-boundary model is validated against the eventual domain and persistence design; remaining detailed mechanics are resolved before final signatures.
- C-08 numeric enforcement is explicitly deferred from the first production contract; retain the accepted structural safety rules and gather sanitized evidence during implementation.
- ADR-009 sequence atomicity remains a normative requirement, while implementation feasibility stays an engineering test gate for the persistence slice.

This document is an engineering preflight, not a new source of normative truth. Blueprint 05 and ADR-009 remain authoritative until a separately reviewed normative revision is merged.
