use buddymux_domain::{
    CancelRequestResult, DomainError, EntityId, Operation, ReconciliationOutcome, Revision,
};
use buddymux_ports::{
    EventDraft, OperationRepository, OperationStoreError, StoredOperation, StoredOperationEvent,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CancelDisposition {
    CancelledImmediately,
    CancellationRequested,
    AlreadyCancelling,
    AlreadyTerminal,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OperationServiceError {
    Store(OperationStoreError),
    Domain(DomainError),
    RevisionConflict { current: Revision },
}

impl From<OperationStoreError> for OperationServiceError {
    fn from(value: OperationStoreError) -> Self {
        match value {
            OperationStoreError::RevisionConflict { current } => Self::RevisionConflict { current },
            other => Self::Store(other),
        }
    }
}

impl From<DomainError> for OperationServiceError {
    fn from(value: DomainError) -> Self {
        Self::Domain(value)
    }
}

/// Application orchestration for the Operation lifecycle. The repository owns
/// the atomic state + sequence + outbox commit; this service owns transitions.
pub struct OperationService<R> {
    repository: R,
}

impl<R: OperationRepository> OperationService<R> {
    pub fn new(repository: R) -> Self {
        Self { repository }
    }

    pub fn create(&self, id: EntityId) -> Result<StoredOperation, OperationServiceError> {
        Ok(self.repository.create(Operation::queued(id))?)
    }

    pub fn get(&self, id: &EntityId) -> Result<Option<StoredOperation>, OperationServiceError> {
        Ok(self.repository.get(id)?)
    }

    pub fn start(
        &self,
        id: &EntityId,
        expected_revision: Revision,
        event: EventDraft,
    ) -> Result<(StoredOperation, StoredOperationEvent), OperationServiceError> {
        self.transition(id, expected_revision, event, |operation| {
            operation.start().map(|_| ())
        })
    }

    pub fn request_cancel(
        &self,
        id: &EntityId,
        event: EventDraft,
    ) -> Result<CancelDisposition, OperationServiceError> {
        let current = self
            .repository
            .get(id)?
            .ok_or_else(|| OperationServiceError::Store(OperationStoreError::NotFound))?;

        if current.operation.status().is_final() {
            return Ok(CancelDisposition::AlreadyTerminal);
        }

        let mut next = current.operation.clone();
        match next.request_cancel()? {
            CancelRequestResult::AlreadyCancelling => Ok(CancelDisposition::AlreadyCancelling),
            CancelRequestResult::CancelledBeforeStart => {
                self.repository
                    .commit_transition(id, current.operation.revision(), next, event)?;
                Ok(CancelDisposition::CancelledImmediately)
            }
            CancelRequestResult::CancellationRequested => {
                self.repository
                    .commit_transition(id, current.operation.revision(), next, event)?;
                Ok(CancelDisposition::CancellationRequested)
            }
        }
    }

    pub fn complete_successfully(
        &self,
        id: &EntityId,
        expected_revision: Revision,
        event: EventDraft,
    ) -> Result<(StoredOperation, StoredOperationEvent), OperationServiceError> {
        self.transition(id, expected_revision, event, |operation| {
            operation.complete_successfully().map(|_| ())
        })
    }

    pub fn complete_with_failure(
        &self,
        id: &EntityId,
        expected_revision: Revision,
        event: EventDraft,
    ) -> Result<(StoredOperation, StoredOperationEvent), OperationServiceError> {
        self.transition(id, expected_revision, event, |operation| {
            operation.complete_with_failure().map(|_| ())
        })
    }

    pub fn acknowledge_cancelled(
        &self,
        id: &EntityId,
        expected_revision: Revision,
        event: EventDraft,
    ) -> Result<(StoredOperation, StoredOperationEvent), OperationServiceError> {
        self.transition(id, expected_revision, event, |operation| {
            operation.acknowledge_cancelled().map(|_| ())
        })
    }

    pub fn require_reconciliation(
        &self,
        id: &EntityId,
        expected_revision: Revision,
        event: EventDraft,
    ) -> Result<(StoredOperation, StoredOperationEvent), OperationServiceError> {
        self.transition(id, expected_revision, event, |operation| {
            operation.require_reconciliation().map(|_| ())
        })
    }

    pub fn resolve_reconciliation(
        &self,
        id: &EntityId,
        expected_revision: Revision,
        outcome: ReconciliationOutcome,
        event: EventDraft,
    ) -> Result<(StoredOperation, StoredOperationEvent), OperationServiceError> {
        self.transition(id, expected_revision, event, |operation| {
            operation.resolve_reconciliation(outcome).map(|_| ())
        })
    }

    fn transition<F>(
        &self,
        id: &EntityId,
        expected_revision: Revision,
        event: EventDraft,
        apply: F,
    ) -> Result<(StoredOperation, StoredOperationEvent), OperationServiceError>
    where
        F: FnOnce(&mut Operation) -> Result<(), DomainError>,
    {
        let current = self
            .repository
            .get(id)?
            .ok_or_else(|| OperationServiceError::Store(OperationStoreError::NotFound))?;

        if current.operation.revision() != expected_revision {
            return Err(OperationServiceError::RevisionConflict {
                current: current.operation.revision(),
            });
        }

        let mut next = current.operation;
        apply(&mut next)?;
        Ok(self
            .repository
            .commit_transition(id, expected_revision, next, event)?)
    }
}

#[cfg(test)]
mod tests {
    use super::{CancelDisposition, OperationService};
    use buddymux_domain::{EntityId, Revision};
    use buddymux_ports::{
        EventDraft, OperationRepository, OperationStoreError, StoredOperation, StoredOperationEvent,
    };
    use std::collections::BTreeMap;
    use std::sync::Mutex;

    #[derive(Default)]
    struct MemoryOperationRepository {
        operations: Mutex<BTreeMap<String, StoredOperation>>,
        events: Mutex<Vec<StoredOperationEvent>>,
    }

    impl OperationRepository for MemoryOperationRepository {
        fn create(
            &self,
            operation: buddymux_domain::Operation,
        ) -> Result<StoredOperation, OperationStoreError> {
            let key = operation.id().as_str().to_owned();
            let mut operations = self.operations.lock().unwrap();
            if operations.contains_key(&key) {
                return Err(OperationStoreError::AlreadyExists);
            }
            let stored = StoredOperation {
                operation,
                last_sequence: 0,
            };
            operations.insert(key, stored.clone());
            Ok(stored)
        }

        fn get(&self, id: &EntityId) -> Result<Option<StoredOperation>, OperationStoreError> {
            Ok(self.operations.lock().unwrap().get(id.as_str()).cloned())
        }

        fn commit_transition(
            &self,
            id: &EntityId,
            expected_revision: Revision,
            next: buddymux_domain::Operation,
            event: EventDraft,
        ) -> Result<(StoredOperation, StoredOperationEvent), OperationStoreError> {
            let mut operations = self.operations.lock().unwrap();
            let current = operations
                .get(id.as_str())
                .ok_or(OperationStoreError::NotFound)?;
            if current.operation.revision() != expected_revision {
                return Err(OperationStoreError::RevisionConflict {
                    current: current.operation.revision(),
                });
            }
            let sequence = current.last_sequence + 1;
            let stored = StoredOperation {
                operation: next.clone(),
                last_sequence: sequence,
            };
            let emitted = StoredOperationEvent {
                event_id: event.event_id,
                subject_id: id.clone(),
                subject_revision: next.revision(),
                sequence,
                event_type: event.event_type.to_owned(),
                occurred_at: event.occurred_at,
            };
            operations.insert(id.as_str().to_owned(), stored.clone());
            self.events.lock().unwrap().push(emitted.clone());
            Ok((stored, emitted))
        }
    }

    fn event(id: &str) -> EventDraft {
        EventDraft {
            event_id: id.to_owned(),
            event_type: "operation.updated",
            occurred_at: "2026-12-25T00:00:00Z".to_owned(),
        }
    }

    fn id() -> EntityId {
        EntityId::new("op-1").unwrap()
    }

    #[test]
    fn lifecycle_transitions_commit_operation_scoped_sequence() {
        let service = OperationService::new(MemoryOperationRepository::default());
        let created = service.create(id()).unwrap();
        assert_eq!(
            created.operation.status(),
            buddymux_domain::OperationStatus::Queued
        );

        let (running, started) = service
            .start(&id(), Revision::initial(), event("evt-1"))
            .unwrap();
        assert_eq!(
            running.operation.status(),
            buddymux_domain::OperationStatus::Running
        );
        assert_eq!(started.sequence, 1);

        let disposition = service.request_cancel(&id(), event("evt-2")).unwrap();
        assert_eq!(disposition, CancelDisposition::CancellationRequested);

        let cancelling = service.get(&id()).unwrap().unwrap();
        assert_eq!(
            cancelling.operation.status(),
            buddymux_domain::OperationStatus::Cancelling
        );
        assert_eq!(cancelling.last_sequence, 2);
    }

    #[test]
    fn repeated_cancel_is_idempotent_and_does_not_emit_another_event() {
        let service = OperationService::new(MemoryOperationRepository::default());
        service.create(id()).unwrap();
        let (running, _) = service
            .start(&id(), Revision::initial(), event("evt-1"))
            .unwrap();
        assert_eq!(
            service
                .request_cancel(&id(), running.operation.revision(), event("evt-2"))
                .unwrap(),
            CancelDisposition::CancellationRequested
        );
        let cancelling = service.get(&id()).unwrap().unwrap();
        assert_eq!(
            service.request_cancel(&id(), event("evt-3")).unwrap(),
            CancelDisposition::AlreadyCancelling
        );
        assert_eq!(service.get(&id()).unwrap().unwrap().last_sequence, 2);
    }

    #[test]
    fn stale_revision_is_rejected_before_transition() {
        let service = OperationService::new(MemoryOperationRepository::default());
        service.create(id()).unwrap();
        service
            .start(&id(), Revision::initial(), event("evt-1"))
            .unwrap();
        assert!(matches!(
            service.start(&id(), Revision::initial(), event("evt-2")),
            Err(super::OperationServiceError::RevisionConflict { .. })
        ));
        assert_eq!(service.get(&id()).unwrap().unwrap().last_sequence, 1);
    }
}
