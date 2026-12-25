use std::{
    collections::BTreeMap,
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};

use buddymux_domain::{EntityId, Operation, OperationStatus, Revision};
use buddymux_ports::{
    EventDraft, OperationRepository, OperationStoreError, StoredOperation, StoredOperationEvent,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct DiskState {
    operations: BTreeMap<String, DiskOperation>,
    sequences: BTreeMap<String, u64>,
    outbox: Vec<DiskEvent>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct DiskOperation {
    status: String,
    revision: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct DiskEvent {
    event_id: String,
    subject_id: String,
    subject_revision: u64,
    sequence: u64,
    event_type: String,
    occurred_at: String,
}

/// Single-writer, file-backed Operation store.
///
/// Each commit writes one complete snapshot containing Operation state,
/// per-subject sequence counters and outbox records, then atomically renames
/// it into place. The runtime must share one repository instance and enforce
/// a single application process for the selected profile. This adapter does
/// not deliver or replay outbox events.
pub struct FileOperationRepository {
    path: PathBuf,
    writer: Mutex<()>,
}

impl FileOperationRepository {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self {
            path: path.into(),
            writer: Mutex::new(()),
        }
    }

    fn read_state(&self) -> Result<DiskState, OperationStoreError> {
        if !self.path.exists() {
            return Ok(DiskState::default());
        }
        let mut file = File::open(&self.path)
            .map_err(|error| OperationStoreError::Persistence(error.to_string()))?;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes)
            .map_err(|error| OperationStoreError::Persistence(error.to_string()))?;
        serde_json::from_slice(&bytes).map_err(|_| OperationStoreError::CorruptRecord)
    }

    fn write_state(&self, state: &DiskState) -> Result<(), OperationStoreError> {
        let parent = self
            .path
            .parent()
            .ok_or(OperationStoreError::CorruptRecord)?;
        fs::create_dir_all(parent)
            .map_err(|error| OperationStoreError::Persistence(error.to_string()))?;
        let temporary = self.path.with_extension("snapshot.tmp");
        let bytes = serde_json::to_vec(state)
            .map_err(|error| OperationStoreError::Persistence(error.to_string()))?;
        let mut file = OpenOptions::new()
            .create(true)
            .truncate(true)
            .write(true)
            .open(&temporary)
            .map_err(|error| OperationStoreError::Persistence(error.to_string()))?;
        file.write_all(&bytes)
            .and_then(|_| file.sync_all())
            .map_err(|error| OperationStoreError::Persistence(error.to_string()))?;
        fs::rename(&temporary, &self.path)
            .map_err(|error| OperationStoreError::Persistence(error.to_string()))?;
        File::open(parent)
            .and_then(|directory| directory.sync_all())
            .map_err(|error| OperationStoreError::Persistence(error.to_string()))?;
        Ok(())
    }

    fn to_domain(id: &str, record: &DiskOperation) -> Result<Operation, OperationStoreError> {
        let entity_id = EntityId::new(id).map_err(|_| OperationStoreError::CorruptRecord)?;
        let revision =
            Revision::new(record.revision).map_err(|_| OperationStoreError::CorruptRecord)?;
        let status = match record.status.as_str() {
            "queued" => OperationStatus::Queued,
            "running" => OperationStatus::Running,
            "cancelling" => OperationStatus::Cancelling,
            "succeeded" => OperationStatus::Succeeded,
            "failed" => OperationStatus::Failed,
            "cancelled" => OperationStatus::Cancelled,
            "needs_reconciliation" => OperationStatus::NeedsReconciliation,
            _ => return Err(OperationStoreError::CorruptRecord),
        };
        Ok(Operation::rehydrate(entity_id, status, revision))
    }

    fn to_disk(operation: &Operation) -> DiskOperation {
        let status = match operation.status() {
            OperationStatus::Queued => "queued",
            OperationStatus::Running => "running",
            OperationStatus::Cancelling => "cancelling",
            OperationStatus::Succeeded => "succeeded",
            OperationStatus::Failed => "failed",
            OperationStatus::Cancelled => "cancelled",
            OperationStatus::NeedsReconciliation => "needs_reconciliation",
        };
        DiskOperation {
            status: status.to_owned(),
            revision: operation.revision().get(),
        }
    }

    fn stored(
        state: &DiskState,
        id: &str,
        record: &DiskOperation,
    ) -> Result<StoredOperation, OperationStoreError> {
        Ok(StoredOperation {
            operation: Self::to_domain(id, record)?,
            last_sequence: state.sequences.get(id).copied().unwrap_or(0),
        })
    }

    #[cfg(test)]
    pub fn outbox_snapshot(&self) -> Result<Vec<StoredOperationEvent>, OperationStoreError> {
        let _guard = self
            .writer
            .lock()
            .map_err(|_| OperationStoreError::CorruptRecord)?;
        let state = self.read_state()?;
        state
            .outbox
            .into_iter()
            .map(|event| {
                Ok(StoredOperationEvent {
                    event_id: event.event_id,
                    subject_id: EntityId::new(event.subject_id)
                        .map_err(|_| OperationStoreError::CorruptRecord)?,
                    subject_revision: Revision::new(event.subject_revision)
                        .map_err(|_| OperationStoreError::CorruptRecord)?,
                    sequence: event.sequence,
                    event_type: event.event_type,
                    occurred_at: event.occurred_at,
                })
            })
            .collect()
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl OperationRepository for FileOperationRepository {
    fn create(&self, operation: Operation) -> Result<StoredOperation, OperationStoreError> {
        let _guard = self
            .writer
            .lock()
            .map_err(|_| OperationStoreError::CorruptRecord)?;
        let id = operation.id().as_str().to_owned();
        let mut state = self.read_state()?;
        if state.operations.contains_key(&id) {
            return Err(OperationStoreError::AlreadyExists);
        }
        state
            .operations
            .insert(id.clone(), Self::to_disk(&operation));
        state.sequences.insert(id.clone(), 0);
        let stored = Self::stored(
            &state,
            &id,
            state
                .operations
                .get(&id)
                .ok_or(OperationStoreError::CorruptRecord)?,
        )?;
        self.write_state(&state)?;
        Ok(stored)
    }

    fn get(&self, id: &EntityId) -> Result<Option<StoredOperation>, OperationStoreError> {
        let _guard = self
            .writer
            .lock()
            .map_err(|_| OperationStoreError::CorruptRecord)?;
        let state = self.read_state()?;
        state
            .operations
            .get(id.as_str())
            .map(|record| Self::stored(&state, id.as_str(), record))
            .transpose()
    }

    fn commit_transition(
        &self,
        id: &EntityId,
        expected_revision: Revision,
        next: Operation,
        event: EventDraft,
    ) -> Result<(StoredOperation, StoredOperationEvent), OperationStoreError> {
        let _guard = self
            .writer
            .lock()
            .map_err(|_| OperationStoreError::CorruptRecord)?;
        if next.id() != id {
            return Err(OperationStoreError::CorruptRecord);
        }
        let mut state = self.read_state()?;
        let current = state
            .operations
            .get(id.as_str())
            .ok_or(OperationStoreError::NotFound)?;
        if current.revision != expected_revision.get() {
            return Err(OperationStoreError::RevisionConflict {
                current: Revision::new(current.revision)
                    .map_err(|_| OperationStoreError::CorruptRecord)?,
            });
        }
        let expected_next = expected_revision
            .next()
            .map_err(|_| OperationStoreError::CorruptRecord)?;
        if next.revision() != expected_next {
            return Err(OperationStoreError::CorruptRecord);
        }
        let sequence = state
            .sequences
            .get(id.as_str())
            .copied()
            .unwrap_or(0)
            .checked_add(1)
            .ok_or(OperationStoreError::CorruptRecord)?;
        let disk_event = DiskEvent {
            event_id: event.event_id.clone(),
            subject_id: id.as_str().to_owned(),
            subject_revision: next.revision().get(),
            sequence,
            event_type: event.event_type.to_owned(),
            occurred_at: event.occurred_at.clone(),
        };
        state
            .operations
            .insert(id.as_str().to_owned(), Self::to_disk(&next));
        state.sequences.insert(id.as_str().to_owned(), sequence);
        state.outbox.push(disk_event);
        let stored = Self::stored(
            &state,
            id.as_str(),
            state
                .operations
                .get(id.as_str())
                .ok_or(OperationStoreError::CorruptRecord)?,
        )?;
        let emitted = StoredOperationEvent {
            event_id: event.event_id,
            subject_id: id.clone(),
            subject_revision: next.revision(),
            sequence,
            event_type: event.event_type.to_owned(),
            occurred_at: event.occurred_at,
        };
        self.write_state(&state)?;
        Ok((stored, emitted))
    }
}

#[cfg(test)]
mod tests {
    use super::FileOperationRepository;
    use buddymux_domain::{EntityId, Operation, OperationStatus, Revision};
    use buddymux_ports::{EventDraft, OperationRepository};
    use std::{
        fs,
        time::{SystemTime, UNIX_EPOCH},
    };

    fn path() -> std::path::PathBuf {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("buddymux-operation-store-{nonce}.json"))
    }

    #[test]
    fn operation_and_sequence_survive_repository_reopen() {
        let path = path();
        let id = EntityId::new("operation-reopen").unwrap();
        {
            let repository = FileOperationRepository::new(&path);
            repository.create(Operation::queued(id.clone())).unwrap();
            repository
                .commit_transition(
                    &id,
                    Revision::initial(),
                    {
                        let mut operation = Operation::queued(id.clone());
                        operation.start().unwrap();
                        operation
                    },
                    EventDraft {
                        event_id: "evt-reopen-1".into(),
                        event_type: "operation.updated",
                        occurred_at: "2026-12-25T00:00:00Z".into(),
                    },
                )
                .unwrap();
        }
        {
            let repository = FileOperationRepository::new(&path);
            let restored = repository.get(&id).unwrap().unwrap();
            assert_eq!(restored.operation.status(), OperationStatus::Running);
            assert_eq!(restored.operation.revision().get(), 2);
            assert_eq!(restored.last_sequence, 1);
            assert_eq!(repository.outbox_snapshot().unwrap().len(), 1);
        }
        fs::remove_file(path).unwrap();
    }
}
