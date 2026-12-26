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

## Current boundary

This foundation migrates Operation state and Outbox persistence. Credential
CRUD, credential redaction, backup UX/retention and platform-specific private
directory permissions remain explicit follow-on acceptance work; no claim is
made that ADR-005's full credential lifecycle is complete.
