# V3 Domain Kernel — Slice 1D.1

> Status: initial pure-domain slice. It is not a product feature or an IPC implementation.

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

The `OperationStatus` enum is an internal domain state machine, not a wire enum. The public Operation DTO's exact representation remains subject to the C-01 contract resolution in `IPC-CONTRACT-INVENTORY.md`.

## Explicitly deferred

- Operation persistence / repository ports and the Application Operation Manager.
- Timestamps, progress payloads, cancellation tokens and result DTOs.
- Event envelopes, sequence scope and subject revisions (C-02 / C-10 remain open).
- Stable IPC error codes and public string values.
- SQLite schema / migrations.
- Tauri commands and frontend event subscriptions.

## Tests

Unit tests cover identifier validation and preservation, revision monotonicity / overflow, queued cancellation, cooperative cancellation, cancellation/completion race, reconciliation, idempotent cancellation and invalid transitions. The tests run within the pure Domain crate and require no Tauri or database.
