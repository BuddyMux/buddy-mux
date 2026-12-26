# V3 Domain Kernel — Operation Vertical Slice

> Status: pure Operation domain aggregate plus Application/Ports/Infrastructure/Runtime/IPC integration through PR #29. This remains a narrow engineering slice, not a general product feature implementation.
> Baseline: `main` at `f98053e` (includes PR #30).

## Scope

This slice establishes three low-level domain concepts that are already required by the frozen V3 blueprint and ADR-009:

- `EntityId`: an opaque stable string identifier; no UUID or storage format is imposed.
- `Revision`: a one-based monotonic concurrency token with checked increment.
- `Operation`: a long-running operation aggregate with explicit lifecycle transitions.

No external Rust dependencies are introduced. The Domain crate remains independent of Tauri, SQLite, filesystem, HTTP, clocks and UI concerns.

## Operation lifecycle

The internal domain state set follows ADR-009:

```text
queued → running → succeeded
   │         ├──→ failed
   │         ├──→ cancelling → cancelled
   │         │          ├──→ succeeded (work crossed completion boundary)
   │         │          ├──→ failed
   │         │          └──→ needs_reconciliation
   │         └──→ needs_reconciliation
   └──→ cancelled

needs_reconciliation → succeeded | failed | cancelled
```

Rules encoded in the aggregate:

1. A queued operation can be cancelled immediately because no worker has begun.
2. A running operation enters `cancelling`; cancellation is cooperative, not rollback.
3. Repeated cancellation requests are idempotent and do not advance revision.
4. A running/cancelling operation may complete successfully or with failure.
5. An uncertain external side effect moves the operation to `needs_reconciliation`; only an explicit reconciliation result can resolve it.
6. Every accepted transition increments the aggregate revision. Invalid transitions leave state and revision unchanged.
7. Once succeeded, failed or cancelled, an operation cannot be reopened.

The `OperationStatus` enum remains an internal Domain type. The Tauri layer defines its own wire enum and maps statuses explicitly; the contract schema also defines the public status independently.

## Implemented outside the Domain crate

- `crates/ports`: `OperationRepository`, event draft/stored-event types and store errors. The port requires atomic Operation state, per-subject sequence and outbox commit; it does not promise delivery/replay.
- `crates/application`: `OperationService` create/get/start/cancel/completion/reconciliation orchestration, expected-revision enforcement and cancellation dispositions.
- `crates/infrastructure`: `FileOperationRepository`, a single-writer JSON snapshot adapter with atomic rename and reopen coverage.
- `crates/runtime`: one shared runtime assembly around the file adapter.
- `apps/desktop/src-tauri`: `operations.get` and `operations.cancel`, explicit wire/error mappings and command tests.
- `contracts/v1`: Operation query/cancel DTO schemas and error code shapes; `apps/desktop/ui/src/ipc/operations.ts` adds the typed two-command adapter and tests.

## Partial / not implemented / decisions pending

- **Partial:** Operation persistence is a JSON snapshot, not SQLite; it assumes one writer and one app process per profile. No migration, multi-process lock, outbox delivery/replay, retention or worker is implemented.
- **Partial:** `operations.get` and `operations.cancel` are wired; `operations.list`, pagination/filter, `getResult`, Operation UI, polling and event subscriptions are absent.
- **Not implemented:** cancellation is modeled and acknowledged, but there is no background executor consuming cancellation requests or driving normal work to completion.
- **Not implemented:** the Blueprint-wide Source/Credential/Model/Route/Gateway/Client/Activity domain and IPC workflows.
- **Decision pending:** event replay, cross-process delivery and retention; exact general mutation idempotency matrix; ADR-009 schema/tool selection remains Deferred. Numeric SafeJsonValue bounds remain deferred as recorded in the contract decisions/preflight.

## Tests

The Domain crate covers identifier/revision invariants and lifecycle transitions. Application tests cover service transitions, per-Operation sequence and stale revision rejection. Infrastructure tests cover persistence/reopen of state, revision, sequence and outbox. Tauri tests cover wire serialization and Operation errors. Vue adapter tests cover command names/arguments, envelopes and schema consistency. These tests establish the implemented slice only; they do not prove event delivery, product workflows, multi-process safety, packaging or real-client compatibility.
