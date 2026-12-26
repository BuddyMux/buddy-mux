use buddymux_domain::{EntityId, Operation, OperationStatus, Revision};
use buddymux_ports::{
    EventDraft, OperationRepository, OperationStoreError, StoredOperation, StoredOperationEvent,
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, backup::Backup};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
    time::Duration,
};

pub struct SqliteOperationRepository {
    path: PathBuf,
    connection: Mutex<Option<Connection>>,
}

impl SqliteOperationRepository {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self {
            path: path.into(),
            connection: Mutex::new(None),
        }
    }
    pub fn path(&self) -> &Path {
        &self.path
    }
    fn parent(path: &Path) -> &Path {
        path.parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."))
    }
    fn map_error(error: rusqlite::Error) -> OperationStoreError {
        match &error {
            rusqlite::Error::SqliteFailure(code, _)
                if code.code == rusqlite::ffi::ErrorCode::DatabaseCorrupt
                    || code.code == rusqlite::ffi::ErrorCode::NotADatabase =>
            {
                OperationStoreError::CorruptRecord
            }
            _ => OperationStoreError::Persistence(error.to_string()),
        }
    }
    fn open(path: &Path) -> Result<Connection, OperationStoreError> {
        fs::create_dir_all(Self::parent(path))
            .map_err(|e| OperationStoreError::Persistence(e.to_string()))?;
        let connection = Connection::open(path).map_err(Self::map_error)?;
        connection
            .busy_timeout(Duration::from_secs(5))
            .map_err(Self::map_error)?;
        connection
            .pragma_update(None, "journal_mode", "WAL")
            .map_err(Self::map_error)?;
        connection
            .pragma_update(None, "synchronous", "FULL")
            .map_err(Self::map_error)?;
        connection
            .pragma_update(None, "foreign_keys", "ON")
            .map_err(Self::map_error)?;
        let version: i64 = connection
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .map_err(Self::map_error)?;
        if version > 1 {
            return Err(OperationStoreError::CorruptRecord);
        }
        if version == 0 {
            connection.execute_batch(
                "BEGIN IMMEDIATE;
                 CREATE TABLE IF NOT EXISTS operations(id TEXT PRIMARY KEY NOT NULL,status TEXT NOT NULL CHECK(status IN ('queued','running','cancelling','succeeded','failed','cancelled','needs_reconciliation')),revision INTEGER NOT NULL CHECK(revision>0));
                 CREATE TABLE IF NOT EXISTS subject_sequences(subject_id TEXT PRIMARY KEY NOT NULL REFERENCES operations(id) ON DELETE CASCADE,sequence INTEGER NOT NULL CHECK(sequence>=0));
                 CREATE TABLE IF NOT EXISTS operation_outbox(event_id TEXT PRIMARY KEY NOT NULL,subject_id TEXT NOT NULL REFERENCES operations(id) ON DELETE CASCADE,subject_revision INTEGER NOT NULL CHECK(subject_revision>0),sequence INTEGER NOT NULL CHECK(sequence>0),event_type TEXT NOT NULL,occurred_at TEXT NOT NULL,UNIQUE(subject_id,sequence));
                 CREATE INDEX IF NOT EXISTS operation_outbox_subject_sequence ON operation_outbox(subject_id,sequence);
                 PRAGMA user_version=1; COMMIT;"
            ).map_err(Self::map_error)?;
        }
        Self::verify_schema(&connection)?;
        Ok(connection)
    }
    fn conn(&self) -> Result<MutexGuard<'_, Option<Connection>>, OperationStoreError> {
        let mut guard = self
            .connection
            .lock()
            .map_err(|_| OperationStoreError::Persistence("connection mutex poisoned".into()))?;
        if guard.is_none() {
            *guard = Some(Self::open(&self.path)?);
        }
        Ok(guard)
    }
    fn status_name(status: OperationStatus) -> &'static str {
        match status {
            OperationStatus::Queued => "queued",
            OperationStatus::Running => "running",
            OperationStatus::Cancelling => "cancelling",
            OperationStatus::Succeeded => "succeeded",
            OperationStatus::Failed => "failed",
            OperationStatus::Cancelled => "cancelled",
            OperationStatus::NeedsReconciliation => "needs_reconciliation",
        }
    }
    fn status(value: &str) -> Result<OperationStatus, OperationStoreError> {
        match value {
            "queued" => Ok(OperationStatus::Queued),
            "running" => Ok(OperationStatus::Running),
            "cancelling" => Ok(OperationStatus::Cancelling),
            "succeeded" => Ok(OperationStatus::Succeeded),
            "failed" => Ok(OperationStatus::Failed),
            "cancelled" => Ok(OperationStatus::Cancelled),
            "needs_reconciliation" => Ok(OperationStatus::NeedsReconciliation),
            _ => Err(OperationStoreError::CorruptRecord),
        }
    }
    fn stored(
        conn: &Connection,
        id: &str,
        status: &str,
        revision: i64,
    ) -> Result<StoredOperation, OperationStoreError> {
        let id = EntityId::new(id).map_err(|_| OperationStoreError::CorruptRecord)?;
        let revision =
            Revision::new(u64::try_from(revision).map_err(|_| OperationStoreError::CorruptRecord)?)
                .map_err(|_| OperationStoreError::CorruptRecord)?;
        let sequence: i64 = conn
            .query_row(
                "SELECT sequence FROM subject_sequences WHERE subject_id=?1",
                [id.as_str()],
                |r| r.get(0),
            )
            .optional()
            .map_err(Self::map_error)?
            .unwrap_or(0);
        Ok(StoredOperation {
            operation: Operation::rehydrate(id, Self::status(status)?, revision),
            last_sequence: u64::try_from(sequence)
                .map_err(|_| OperationStoreError::CorruptRecord)?,
        })
    }
    fn integrity(conn: &Connection) -> Result<(), OperationStoreError> {
        let result: String = conn
            .query_row("PRAGMA integrity_check", [], |r| r.get(0))
            .map_err(Self::map_error)?;
        if result == "ok" {
            Ok(())
        } else {
            Err(OperationStoreError::CorruptRecord)
        }
    }
    fn verify_schema(conn: &Connection) -> Result<(), OperationStoreError> {
        let mut stmt = conn
            .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('operations','subject_sequences','operation_outbox')")
            .map_err(Self::map_error)?;
        let tables = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(Self::map_error)?
            .collect::<Result<std::collections::HashSet<_>, _>>()
            .map_err(Self::map_error)?;
        for required in ["operations", "subject_sequences", "operation_outbox"] {
            if !tables.contains(required) {
                return Err(OperationStoreError::CorruptRecord);
            }
        }
        Ok(())
    }
    fn sidecars(path: &Path) -> [PathBuf; 2] {
        let wal = PathBuf::from(format!("{}-wal", path.display()));
        let shm = PathBuf::from(format!("{}-shm", path.display()));
        [wal, shm]
    }
    fn remove_sidecars(path: &Path) {
        for sidecar in Self::sidecars(path) {
            let _ = fs::remove_file(sidecar);
        }
    }
    pub fn backup_to(&self, destination: impl AsRef<Path>) -> Result<(), OperationStoreError> {
        let destination = destination.as_ref();
        fs::create_dir_all(Self::parent(destination))
            .map_err(|e| OperationStoreError::Persistence(e.to_string()))?;
        let guard = self.conn()?;
        let source = guard.as_ref().ok_or(OperationStoreError::CorruptRecord)?;
        let mut target = Connection::open(destination).map_err(Self::map_error)?;
        {
            let backup = Backup::new(source, &mut target).map_err(Self::map_error)?;
            backup
                .run_to_completion(16, Duration::from_millis(10), None)
                .map_err(Self::map_error)?;
        }
        Self::integrity(&target)
    }
    pub fn restore_from(
        backup_path: impl AsRef<Path>,
        target_path: impl AsRef<Path>,
    ) -> Result<(), OperationStoreError> {
        let backup_path = backup_path.as_ref();
        let target_path = target_path.as_ref();
        fs::create_dir_all(Self::parent(target_path))
            .map_err(|e| OperationStoreError::Persistence(e.to_string()))?;
        let source = Connection::open(backup_path).map_err(Self::map_error)?;
        Self::integrity(&source)?;
        let source_version: i64 = source
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .map_err(Self::map_error)?;
        if source_version != 1 {
            return Err(OperationStoreError::CorruptRecord);
        }
        Self::verify_schema(&source)?;
        let temporary = target_path.with_extension("restore.tmp");
        let rollback = target_path.with_extension("pre-restore");
        let _ = fs::remove_file(&temporary);
        Self::remove_sidecars(&temporary);
        let mut target = Connection::open(&temporary).map_err(Self::map_error)?;
        {
            let backup = Backup::new(&source, &mut target).map_err(Self::map_error)?;
            backup
                .run_to_completion(16, Duration::from_millis(10), None)
                .map_err(Self::map_error)?;
        }
        Self::integrity(&target)?;
        let restored_version: i64 = target
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .map_err(Self::map_error)?;
        if restored_version != 1 {
            return Err(OperationStoreError::CorruptRecord);
        }
        Self::verify_schema(&target)?;
        drop(target);
        drop(source);
        let had_target = target_path.exists();
        if had_target {
            let _ = fs::remove_file(&rollback);
            Self::remove_sidecars(&rollback);
            fs::rename(target_path, &rollback)
                .map_err(|e| OperationStoreError::Persistence(e.to_string()))?;
            Self::remove_sidecars(target_path);
        }
        if let Err(error) = fs::rename(&temporary, target_path) {
            if had_target {
                Self::remove_sidecars(target_path);
                Self::remove_sidecars(&rollback);
                let _ = fs::rename(&rollback, target_path);
            }
            let _ = fs::remove_file(&temporary);
            Self::remove_sidecars(&temporary);
            return Err(OperationStoreError::Persistence(error.to_string()));
        }
        Ok(())
    }
    #[cfg(test)]
    pub fn outbox_snapshot(&self) -> Result<Vec<StoredOperationEvent>, OperationStoreError> {
        let guard = self.conn()?;
        let conn = guard.as_ref().ok_or(OperationStoreError::CorruptRecord)?;
        let mut stmt=conn.prepare("SELECT event_id,subject_id,subject_revision,sequence,event_type,occurred_at FROM operation_outbox ORDER BY subject_id,sequence").map_err(Self::map_error)?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                ))
            })
            .map_err(Self::map_error)?;
        rows.map(|row| {
            let (event_id, subject_id, revision, sequence, event_type, occurred_at) =
                row.map_err(Self::map_error)?;
            Ok(StoredOperationEvent {
                event_id,
                subject_id: EntityId::new(subject_id)
                    .map_err(|_| OperationStoreError::CorruptRecord)?,
                subject_revision: Revision::new(
                    u64::try_from(revision).map_err(|_| OperationStoreError::CorruptRecord)?,
                )
                .map_err(|_| OperationStoreError::CorruptRecord)?,
                sequence: u64::try_from(sequence)
                    .map_err(|_| OperationStoreError::CorruptRecord)?,
                event_type,
                occurred_at,
            })
        })
        .collect()
    }
}
impl OperationRepository for SqliteOperationRepository {
    fn create(&self, operation: Operation) -> Result<StoredOperation, OperationStoreError> {
        let guard = self.conn()?;
        let conn = guard.as_ref().ok_or(OperationStoreError::CorruptRecord)?;
        let tx = conn.unchecked_transaction().map_err(Self::map_error)?;
        let id = operation.id().as_str();
        let revision = i64::try_from(operation.revision().get())
            .map_err(|_| OperationStoreError::CorruptRecord)?;
        let exists: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM operations WHERE id=?1)",
                [id],
                |r| r.get(0),
            )
            .map_err(Self::map_error)?;
        if exists {
            return Err(OperationStoreError::AlreadyExists);
        }
        tx.execute(
            "INSERT INTO operations(id,status,revision) VALUES(?1,?2,?3)",
            rusqlite::params![id, Self::status_name(operation.status()), revision],
        )
        .map_err(Self::map_error)?;
        tx.execute(
            "INSERT INTO subject_sequences(subject_id,sequence) VALUES(?1,0)",
            [id],
        )
        .map_err(Self::map_error)?;
        let stored = Self::stored(&tx, id, Self::status_name(operation.status()), revision)?;
        tx.commit().map_err(Self::map_error)?;
        Ok(stored)
    }
    fn get(&self, id: &EntityId) -> Result<Option<StoredOperation>, OperationStoreError> {
        let guard = self.conn()?;
        let conn = guard.as_ref().ok_or(OperationStoreError::CorruptRecord)?;
        let row = conn
            .query_row(
                "SELECT status,revision FROM operations WHERE id=?1",
                [id.as_str()],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)),
            )
            .optional()
            .map_err(Self::map_error)?;
        row.map(|(s, r)| Self::stored(conn, id.as_str(), &s, r))
            .transpose()
    }
    fn commit_transition(
        &self,
        id: &EntityId,
        expected_revision: Revision,
        next: Operation,
        event: EventDraft,
    ) -> Result<(StoredOperation, StoredOperationEvent), OperationStoreError> {
        if next.id() != id {
            return Err(OperationStoreError::CorruptRecord);
        }
        let mut guard = self.conn()?;
        let conn = guard.as_mut().ok_or(OperationStoreError::CorruptRecord)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(Self::map_error)?;
        let current: Option<i64> = tx
            .query_row(
                "SELECT revision FROM operations WHERE id=?1",
                [id.as_str()],
                |r| r.get(0),
            )
            .optional()
            .map_err(Self::map_error)?;
        let current = current.ok_or(OperationStoreError::NotFound)?;
        if current
            != i64::try_from(expected_revision.get())
                .map_err(|_| OperationStoreError::CorruptRecord)?
        {
            return Err(OperationStoreError::RevisionConflict {
                current: Revision::new(
                    u64::try_from(current).map_err(|_| OperationStoreError::CorruptRecord)?,
                )
                .map_err(|_| OperationStoreError::CorruptRecord)?,
            });
        }
        if next.revision()
            != expected_revision
                .next()
                .map_err(|_| OperationStoreError::CorruptRecord)?
        {
            return Err(OperationStoreError::CorruptRecord);
        }
        let seq: i64 = tx
            .query_row(
                "SELECT sequence FROM subject_sequences WHERE subject_id=?1",
                [id.as_str()],
                |r| r.get(0),
            )
            .map_err(Self::map_error)?;
        let seq = seq
            .checked_add(1)
            .ok_or(OperationStoreError::CorruptRecord)?;
        let rev =
            i64::try_from(next.revision().get()).map_err(|_| OperationStoreError::CorruptRecord)?;
        tx.execute(
            "UPDATE operations SET status=?1,revision=?2 WHERE id=?3 AND revision=?4",
            rusqlite::params![Self::status_name(next.status()), rev, id.as_str(), current],
        )
        .map_err(Self::map_error)?;
        tx.execute(
            "UPDATE subject_sequences SET sequence=?1 WHERE subject_id=?2",
            rusqlite::params![seq, id.as_str()],
        )
        .map_err(Self::map_error)?;
        tx.execute("INSERT INTO operation_outbox(event_id,subject_id,subject_revision,sequence,event_type,occurred_at) VALUES(?1,?2,?3,?4,?5,?6)",rusqlite::params![event.event_id,id.as_str(),rev,seq,event.event_type,event.occurred_at]).map_err(Self::map_error)?;
        let stored = Self::stored(&tx, id.as_str(), Self::status_name(next.status()), rev)?;
        let emitted = StoredOperationEvent {
            event_id: event.event_id,
            subject_id: id.clone(),
            subject_revision: next.revision(),
            sequence: u64::try_from(seq).map_err(|_| OperationStoreError::CorruptRecord)?,
            event_type: event.event_type.to_owned(),
            occurred_at: event.occurred_at,
        };
        tx.commit().map_err(Self::map_error)?;
        Ok((stored, emitted))
    }
}
#[cfg(test)]
mod tests {
    use super::SqliteOperationRepository;
    use buddymux_domain::{EntityId, Operation, OperationStatus, Revision};
    use buddymux_ports::{
        EventDraft, OperationRepository, OperationStoreError, StoredOperation, StoredOperationEvent,
    };
    use std::{
        fs,
        path::PathBuf,
        process::{self, Command},
        time::{SystemTime, UNIX_EPOCH},
    };
    fn path(label: &str) -> PathBuf {
        let n = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("buddymux-{label}-{n}.db"))
    }
    fn event(id: &str) -> EventDraft {
        EventDraft {
            event_id: id.into(),
            event_type: "operation.updated",
            occurred_at: "2026-12-26T00:00:00Z".into(),
        }
    }
    fn cleanup(path: PathBuf) {
        let _ = fs::remove_file(&path);
        let _ = fs::remove_file(path.with_extension("db-wal"));
        let _ = fs::remove_file(path.with_extension("db-shm"));
    }
    struct SqliteFixture(PathBuf);

    impl SqliteFixture {
        fn new(label: &str) -> Self {
            let directory = path(label).with_extension("");
            fs::create_dir(&directory).unwrap();
            Self(directory)
        }
    }

    impl Drop for SqliteFixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn start_operation(
        repo: &SqliteOperationRepository,
        id: &EntityId,
        event_id: &str,
    ) -> (StoredOperation, StoredOperationEvent) {
        let mut next = Operation::queued(id.clone());
        next.start().unwrap();
        repo.commit_transition(id, Revision::initial(), next, event(event_id))
            .unwrap()
    }

    #[test]
    fn online_backup_includes_uncheckpointed_wal_and_restore_preserves_previous_target() {
        let fixture = SqliteFixture::new("wal-backup");
        let db = fixture.0.join("source.db");
        let backup = fixture.0.join("backup.db");
        let main_only = fixture.0.join("main-only.db");
        let restored = fixture.0.join("restored.db");
        let id = EntityId::new("operation-sqlite").unwrap();
        let previous_id = EntityId::new("operation-previous").unwrap();
        let repo = SqliteOperationRepository::new(&db);
        let baseline = repo.create(Operation::queued(id.clone())).unwrap();
        {
            let guard = repo.conn().unwrap();
            let conn = guard.as_ref().unwrap();
            conn.pragma_update(None, "wal_autocheckpoint", 0).unwrap();
            let busy: i64 = conn
                .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| row.get(0))
                .unwrap();
            assert_eq!(busy, 0);
        }
        let (committed, committed_event) = start_operation(&repo, &id, "evt-wal");
        fs::copy(&db, &main_only).unwrap();
        let main_only_repo = SqliteOperationRepository::new(main_only);
        assert_eq!(main_only_repo.get(&id).unwrap(), Some(baseline));
        assert!(main_only_repo.outbox_snapshot().unwrap().is_empty());
        drop(main_only_repo);

        repo.backup_to(&backup).unwrap();
        let previous = {
            let target = SqliteOperationRepository::new(&restored);
            target
                .create(Operation::queued(previous_id.clone()))
                .unwrap();
            start_operation(&target, &previous_id, "evt-previous")
        };
        SqliteOperationRepository::restore_from(&backup, &restored).unwrap();
        let recovered = SqliteOperationRepository::new(&restored);
        assert_eq!(recovered.get(&id).unwrap(), Some(committed));
        assert_eq!(recovered.outbox_snapshot().unwrap(), vec![committed_event]);
        assert_eq!(recovered.get(&previous_id).unwrap(), None);

        let rollback = SqliteOperationRepository::new(restored.with_extension("pre-restore"));
        assert_eq!(rollback.get(&previous_id).unwrap(), Some(previous.0));
        assert_eq!(rollback.outbox_snapshot().unwrap(), vec![previous.1]);
        assert_eq!(rollback.get(&id).unwrap(), None);
    }

    #[test]
    fn outbox_insert_failure_rolls_back_status_revision_and_sequence() {
        let fixture = SqliteFixture::new("outbox-rollback");
        let db = fixture.0.join("operations.db");
        let id = EntityId::new("operation-rollback").unwrap();
        let repo = SqliteOperationRepository::new(&db);
        repo.create(Operation::queued(id.clone())).unwrap();
        let (before, first_event) = start_operation(&repo, &id, "evt-existing");
        let revision = before.operation.revision();
        let mut next = before.operation.clone();
        next.complete_successfully().unwrap();
        assert!(matches!(
            repo.commit_transition(&id, revision, next.clone(), event("evt-existing")),
            Err(OperationStoreError::Persistence(message))
                if message.contains("operation_outbox.event_id")
        ));
        drop(repo);

        let reopened = SqliteOperationRepository::new(&db);
        assert_eq!(reopened.get(&id).unwrap(), Some(before));
        assert_eq!(
            reopened.outbox_snapshot().unwrap(),
            vec![first_event.clone()]
        );
        let (retried, second_event) = reopened
            .commit_transition(&id, revision, next.clone(), event("evt-retry"))
            .unwrap();
        assert_eq!(retried.operation, next);
        assert_eq!(retried.last_sequence, 2);
        assert_eq!(second_event.sequence, 2);
        assert_eq!(
            reopened.outbox_snapshot().unwrap(),
            vec![first_event, second_event]
        );
    }

    #[test]
    fn committed_operation_and_outbox_survive_process_restart() {
        let fixture = SqliteFixture::new("process-restart");
        let db = fixture.0.join("operations.db");
        for phase in ["write", "recover"] {
            let output = Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "sqlite_operation_repository::tests::operation_restart_process",
                    "--ignored",
                ])
                .env("BUDDYMUX_TEST_SQLITE_RESTART", phase)
                .env("BUDDYMUX_TEST_SQLITE_FIXTURE", &fixture.0)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{phase} child failed: {}\n{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
            if phase == "write" {
                assert!(fs::metadata(db.with_extension("db-wal")).unwrap().len() > 32);
            }
        }
        let reopened = SqliteOperationRepository::new(&db);
        let id = EntityId::new("operation-restart").unwrap();
        let stored = reopened.get(&id).unwrap().unwrap();
        assert_eq!(stored.operation.status(), OperationStatus::Succeeded);
        assert_eq!(stored.operation.revision().get(), 3);
        assert_eq!(stored.last_sequence, 2);
        let events = reopened.outbox_snapshot().unwrap();
        assert_eq!(events.len(), 2);
        assert_eq!(events[1].event_id, "evt-recovered");
        assert_eq!(events[1].subject_id, id);
        assert_eq!(events[1].subject_revision, stored.operation.revision());
        assert_eq!(events[1].sequence, stored.last_sequence);
    }

    #[test]
    #[ignore = "invoked by committed_operation_and_outbox_survive_process_restart"]
    fn operation_restart_process() {
        let Ok(phase) = std::env::var("BUDDYMUX_TEST_SQLITE_RESTART") else {
            return;
        };
        let fixture = PathBuf::from(std::env::var_os("BUDDYMUX_TEST_SQLITE_FIXTURE").unwrap());
        assert_eq!(fixture.parent(), Some(std::env::temp_dir().as_path()));
        assert!(
            fixture
                .file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("buddymux-process-restart-")
        );
        let repo = SqliteOperationRepository::new(fixture.join("operations.db"));
        let id = EntityId::new("operation-restart").unwrap();
        match phase.as_str() {
            "write" => {
                repo.create(Operation::queued(id.clone())).unwrap();
                start_operation(&repo, &id, "evt-before-exit");
                process::exit(0);
            }
            "recover" => {
                let recovered = repo.get(&id).unwrap().unwrap();
                assert_eq!(recovered.operation.status(), OperationStatus::Running);
                assert_eq!(recovered.operation.revision().get(), 2);
                assert_eq!(recovered.last_sequence, 1);
                let expected = event("evt-before-exit");
                assert_eq!(
                    repo.outbox_snapshot().unwrap(),
                    vec![StoredOperationEvent {
                        event_id: expected.event_id,
                        subject_id: id.clone(),
                        subject_revision: recovered.operation.revision(),
                        sequence: 1,
                        event_type: expected.event_type.into(),
                        occurred_at: expected.occurred_at,
                    }]
                );
                let revision = recovered.operation.revision();
                let mut next = recovered.operation;
                next.complete_successfully().unwrap();
                repo.commit_transition(&id, revision, next, event("evt-recovered"))
                    .unwrap();
            }
            _ => panic!("unknown SQLite restart test phase"),
        }
    }
    #[test]
    fn revision_conflict_does_not_change_operation_sequence_or_outbox() {
        let db = path("conflict");
        let id = EntityId::new("operation-conflict").unwrap();
        let repo = SqliteOperationRepository::new(&db);
        repo.create(Operation::queued(id.clone())).unwrap();
        let mut next = Operation::queued(id.clone());
        next.start().unwrap();
        assert!(matches!(
            repo.commit_transition(&id, Revision::new(9).unwrap(), next, event("evt-conflict")),
            Err(buddymux_ports::OperationStoreError::RevisionConflict { .. })
        ));
        let stored = repo.get(&id).unwrap().unwrap();
        assert_eq!(stored.operation.status(), OperationStatus::Queued);
        assert_eq!(stored.last_sequence, 0);
        assert!(repo.outbox_snapshot().unwrap().is_empty());
        drop(repo);
        cleanup(db);
    }
    #[test]
    fn restore_from_removes_stale_wal_and_shm_sidecars() {
        let source = path("sidecar-source");
        let backup = path("sidecar-backup");
        let restored = path("sidecar-restored");
        let id = EntityId::new("operation-sidecar").unwrap();
        {
            let repo = SqliteOperationRepository::new(&source);
            repo.create(Operation::queued(id.clone())).unwrap();
            repo.backup_to(&backup).unwrap();
        }
        {
            let repo = SqliteOperationRepository::new(&restored);
            repo.create(Operation::queued(EntityId::new("operation-old").unwrap()))
                .unwrap();
        }
        for sidecar in SqliteOperationRepository::sidecars(&restored) {
            fs::write(&sidecar, b"stale-wal-sidecar").unwrap();
        }
        SqliteOperationRepository::restore_from(&backup, &restored).unwrap();
        let repo = SqliteOperationRepository::new(&restored);
        assert!(repo.get(&id).unwrap().is_some());
        assert!(
            repo.get(&EntityId::new("operation-old").unwrap())
                .unwrap()
                .is_none()
        );
        drop(repo);
        for sidecar in SqliteOperationRepository::sidecars(&restored) {
            assert!(!sidecar.exists());
        }
        for sidecar in SqliteOperationRepository::sidecars(&restored.with_extension("pre-restore"))
        {
            assert!(!sidecar.exists());
        }
        let _ = fs::remove_file(restored.with_extension("pre-restore"));
        cleanup(source);
        cleanup(backup);
        cleanup(restored);
    }
    #[test]
    fn restore_rejects_valid_sqlite_file_without_buddymux_schema() {
        let invalid = path("invalid-backup");
        let target = path("restore-target");
        {
            let conn = rusqlite::Connection::open(&invalid).unwrap();
            conn.execute_batch("CREATE TABLE unrelated(value TEXT);")
                .unwrap();
        }
        {
            let repo = SqliteOperationRepository::new(&target);
            let id = EntityId::new("operation-preserved").unwrap();
            repo.create(Operation::queued(id.clone())).unwrap();
            drop(repo);
        }
        assert!(matches!(
            SqliteOperationRepository::restore_from(&invalid, &target),
            Err(buddymux_ports::OperationStoreError::CorruptRecord)
        ));
        let repo = SqliteOperationRepository::new(&target);
        assert!(
            repo.get(&EntityId::new("operation-preserved").unwrap())
                .unwrap()
                .is_some()
        );
        drop(repo);
        cleanup(invalid);
        cleanup(target);
    }
    #[test]
    fn open_rejects_missing_schema_at_current_user_version() {
        let db = path("missing-schema");
        {
            let conn = rusqlite::Connection::open(&db).unwrap();
            conn.pragma_update(None, "user_version", 1).unwrap();
        }
        let repo = SqliteOperationRepository::new(&db);
        assert!(matches!(
            repo.get(&EntityId::new("operation-1").unwrap()),
            Err(buddymux_ports::OperationStoreError::CorruptRecord)
        ));
        cleanup(db);
    }
    #[test]
    fn restore_from_rejects_current_version_without_tables_and_keeps_rollback_absent() {
        let invalid = path("invalid-version-one-backup");
        let target = path("version-one-restore-target");
        let id = EntityId::new("operation-version-one-preserved").unwrap();
        {
            let conn = rusqlite::Connection::open(&invalid).unwrap();
            conn.pragma_update(None, "user_version", 1).unwrap();
        }
        {
            let repo = SqliteOperationRepository::new(&target);
            repo.create(Operation::queued(id.clone())).unwrap();
        }
        assert!(matches!(
            SqliteOperationRepository::restore_from(&invalid, &target),
            Err(buddymux_ports::OperationStoreError::CorruptRecord)
        ));
        let repo = SqliteOperationRepository::new(&target);
        assert_eq!(
            repo.get(&id).unwrap().unwrap().operation.status(),
            OperationStatus::Queued
        );
        drop(repo);
        assert!(!target.with_extension("pre-restore").exists());
        cleanup(invalid);
        cleanup(target);
    }
}
