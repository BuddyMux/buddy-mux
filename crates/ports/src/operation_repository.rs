use buddymux_domain::{EntityId, Operation, Revision};

/// Metadata for an Operation event. The repository assigns the durable
/// per-subject sequence and commits this record with the Operation snapshot.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EventDraft {
    pub event_id: String,
    pub event_type: &'static str,
    pub occurred_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredOperationEvent {
    pub event_id: String,
    pub subject_id: EntityId,
    pub subject_revision: Revision,
    pub sequence: u64,
    pub event_type: String,
    pub occurred_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredOperation {
    pub operation: Operation,
    pub last_sequence: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OperationStoreError {
    NotFound,
    AlreadyExists,
    RevisionConflict { current: Revision },
    CorruptRecord,
    Persistence(String),
}

/// Atomic persistence boundary for Operation state and its event outbox.
///
/// Implementations MUST persist the updated Operation, increment its
/// per-subject sequence, and append the matching outbox event as one atomic
/// commit. A partial commit is not permitted. Delivery/replay is outside this
/// trait's guarantee.
pub trait OperationRepository: Send + Sync {
    fn create(&self, operation: Operation) -> Result<StoredOperation, OperationStoreError>;
    fn get(&self, id: &EntityId) -> Result<Option<StoredOperation>, OperationStoreError>;
    fn commit_transition(
        &self,
        id: &EntityId,
        expected_revision: Revision,
        next: Operation,
        event: EventDraft,
    ) -> Result<(StoredOperation, StoredOperationEvent), OperationStoreError>;
}
