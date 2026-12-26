# SQLite Persistence Foundation

## Scope

The V3 Runtime now uses a SQLite-backed Operation repository at
`buddymux.db`. The existing file snapshot adapter remains available only as a
legacy/test adapter; it is no longer selected by the desktop composition root.

## Durability and transaction boundary

- Connections enable WAL, FULL synchronous durability, foreign keys and a
  bounded busy timeout.
- Schema changes are versioned with SQLite `user_version`. On every open, the
  required tables (`operations`, `subject_sequences`, `operation_outbox`) are
  verified; a missing table or unsupported `user_version` maps to
  `CorruptRecord`.
- Operation creation commits the initial aggregate and subject sequence in one
  transaction.
- Every transition uses an IMMEDIATE transaction and commits the aggregate
  status/revision, per-subject sequence increment and Outbox row together.
- A failed statement or revision conflict rolls back the transaction. The
  Outbox remains a durable record; this adapter does not claim event delivery,
  replay, retention or cross-process dispatch.

## Backup and restore

- `backup_to` uses rusqlite's SQLite Online Backup API, not a raw copy of the
  main database file. It verifies the resulting copy with
  `PRAGMA integrity_check`.
- `restore_from` validates the source and the temporary copy with
  `PRAGMA integrity_check`, `user_version == 1` and the required BuddyMux table
  set before replacing the target, so an intact but unrelated SQLite file
  cannot overwrite the database. Stale `-wal` and `-shm` sidecars are removed
  around the swap so an old WAL cannot be picked up by the restored database.
  The previous target is retained as `.pre-restore`; callers must close all
  target connections before restoring.
- A backup includes every table in the SQLite database, including credentials
  added by future migrations. Treat it as sensitive even when the current
  Operation-only schema contains no Secret values.
- This is a consistency mechanism, not encryption. File permissions and backup
  retention remain platform/product responsibilities under ADR-005.

## Phase 1 key capability acceptance

Run `cargo test -p buddymux-infrastructure --locked sqlite_operation_repository::tests`.
The cases use disposable databases and the real SQLite repository; they do not
open the desktop application's data directory.

| Capability | Acceptance evidence |
|---|---|
| Persistence and process restart | A writer commits an Operation transition and exits without dropping its connection. The parent confirms WAL frames remain. A separate process opens the same database, verifies the committed status, revision, sequence and Outbox record, then commits the next transition at revision 3 and sequence 2. The parent verifies that write persisted as well. |
| Transaction consistency | A duplicate Outbox event ID fails the insert after the state and sequence updates have run. Reopening reads the exact prior Operation and Outbox; a retry with a fresh ID uses the next sequence without a gap. This complements the existing stale-revision test, which rejects before writes. |
| Backup and offline restore | With the source connection open and auto-checkpoint disabled, a main-file-only copy is first shown to lack the latest commit. Online backup followed by restore recovers the full Operation and Outbox, and the pre-restore file retains the previous target's data. Existing tests cover stale sidecar cleanup and invalid version or schema rejection before replacement. |

The restart test exercises repository-level recovery of a committed write after a
process exit, not desktop lifecycle or resumption of background work. The rollback
test covers a failing SQLite statement, not process termination during a write,
`COMMIT` failure or power loss. Backup coverage does not establish restore into
an open target, failure or interruption during the file swap, or live-write
concurrency guarantees. Platform-specific file protection and the credential
lifecycle are not part of this acceptance.

## Current boundary

This foundation migrates Operation state and Outbox persistence. Credential
CRUD, credential redaction, backup UX/retention and platform-specific private
directory permissions remain explicit follow-on acceptance work; no claim is
made that ADR-005's full credential lifecycle is complete.
