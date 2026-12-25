# Infrastructure

Concrete implementations of Ports: SQLite repositories and migrations, credential persistence, platform filesystem operations, and client configuration transaction primitives.

Implement ADR-005 and ADR-008 explicitly. File permissions do not equal encryption; consistent SQLite backup/restore must be verified.


## Operation persistence

`FileOperationRepository` is the first single-writer persistence adapter for the Operation lifecycle. It stores Operation snapshots, per-Operation sequence counters and outbox records in one JSON snapshot file. Each transition writes a complete temporary snapshot, syncs it, atomically renames it into place and syncs the containing directory.

The adapter is intentionally scoped to the current macOS technical preview. The runtime must share one repository instance and enforce a single application process per profile. It does not provide multi-process writer coordination, outbox delivery, replay or retention policy. Those guarantees must not be inferred from durable local storage alone.
