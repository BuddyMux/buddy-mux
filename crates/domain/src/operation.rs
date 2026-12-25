use crate::{DomainError, EntityId, Revision};

/// Internal lifecycle state for a long-running operation.
///
/// This is a domain state machine, not a serialized IPC enum. Whether
/// transitional states are exposed in a public Operation DTO is governed by
/// the production contract decisions, not by this Rust representation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum OperationStatus {
    Queued,
    Running,
    Cancelling,
    Succeeded,
    Failed,
    Cancelled,
    NeedsReconciliation,
}

impl OperationStatus {
    pub const fn is_final(self) -> bool {
        matches!(self, Self::Succeeded | Self::Failed | Self::Cancelled)
    }

    pub const fn is_active(self) -> bool {
        matches!(self, Self::Queued | Self::Running | Self::Cancelling)
    }
}

/// User / worker action used in invalid-transition diagnostics.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum OperationAction {
    Start,
    RequestCancellation,
    CompleteSuccessfully,
    CompleteWithFailure,
    AcknowledgeCancellation,
    RequireReconciliation,
    ResolveReconciliation,
}

/// Result of asking an operation to cancel.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CancelRequestResult {
    /// The operation had not started, so no worker cancellation was required.
    CancelledBeforeStart,
    /// A running operation must cooperatively observe the request.
    CancellationRequested,
    /// A cancellation request already exists; this is an idempotent no-op.
    AlreadyCancelling,
}

/// Outcome established after an operation enters reconciliation.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReconciliationOutcome {
    Succeeded,
    Failed,
    Cancelled,
}

/// Minimal long-running operation aggregate.
///
/// Timestamps, progress payloads, result DTOs, persistence and event envelopes
/// belong to Application / Infrastructure / production contracts. Every
/// accepted state transition increments the aggregate revision.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Operation {
    id: EntityId,
    status: OperationStatus,
    revision: Revision,
}

impl Operation {
    pub fn queued(id: EntityId) -> Self {
        Self {
            id,
            status: OperationStatus::Queued,
            revision: Revision::initial(),
        }
    }

    /// Rehydrates an operation from a trusted persistence record.
    ///
    /// Persistence adapters must validate the stored ID and one-based revision
    /// before calling this constructor. This does not expose a wire DTO.
    pub fn rehydrate(id: EntityId, status: OperationStatus, revision: Revision) -> Self {
        Self {
            id,
            status,
            revision,
        }
    }

    pub fn id(&self) -> &EntityId {
        &self.id
    }

    pub const fn status(&self) -> OperationStatus {
        self.status
    }

    pub const fn revision(&self) -> Revision {
        self.revision
    }

    pub fn start(&mut self) -> Result<Revision, DomainError> {
        self.transition(
            OperationAction::Start,
            &[OperationStatus::Queued],
            OperationStatus::Running,
        )
    }

    pub fn request_cancel(&mut self) -> Result<CancelRequestResult, DomainError> {
        match self.status {
            OperationStatus::Queued => {
                self.transition(
                    OperationAction::RequestCancellation,
                    &[OperationStatus::Queued],
                    OperationStatus::Cancelled,
                )?;
                Ok(CancelRequestResult::CancelledBeforeStart)
            }
            OperationStatus::Running => {
                self.transition(
                    OperationAction::RequestCancellation,
                    &[OperationStatus::Running],
                    OperationStatus::Cancelling,
                )?;
                Ok(CancelRequestResult::CancellationRequested)
            }
            OperationStatus::Cancelling => Ok(CancelRequestResult::AlreadyCancelling),
            _ => Err(self.invalid_transition(OperationAction::RequestCancellation)),
        }
    }

    /// Records that the work completed successfully.
    ///
    /// A cancellation request is cooperative. If the work crossed its
    /// completion boundary before observing cancellation, success remains the
    /// truthful terminal result.
    pub fn complete_successfully(&mut self) -> Result<Revision, DomainError> {
        self.transition(
            OperationAction::CompleteSuccessfully,
            &[OperationStatus::Running, OperationStatus::Cancelling],
            OperationStatus::Succeeded,
        )
    }

    pub fn complete_with_failure(&mut self) -> Result<Revision, DomainError> {
        self.transition(
            OperationAction::CompleteWithFailure,
            &[OperationStatus::Running, OperationStatus::Cancelling],
            OperationStatus::Failed,
        )
    }

    /// Records that a worker has reached a safe cancellation boundary.
    pub fn acknowledge_cancelled(&mut self) -> Result<Revision, DomainError> {
        self.transition(
            OperationAction::AcknowledgeCancellation,
            &[OperationStatus::Cancelling],
            OperationStatus::Cancelled,
        )
    }

    /// Suspends an operation whose external side effect cannot yet be
    /// classified as successful or failed.
    pub fn require_reconciliation(&mut self) -> Result<Revision, DomainError> {
        self.transition(
            OperationAction::RequireReconciliation,
            &[OperationStatus::Running, OperationStatus::Cancelling],
            OperationStatus::NeedsReconciliation,
        )
    }

    /// Resolves a reconciliation only after external state has been checked.
    pub fn resolve_reconciliation(
        &mut self,
        outcome: ReconciliationOutcome,
    ) -> Result<Revision, DomainError> {
        let target = match outcome {
            ReconciliationOutcome::Succeeded => OperationStatus::Succeeded,
            ReconciliationOutcome::Failed => OperationStatus::Failed,
            ReconciliationOutcome::Cancelled => OperationStatus::Cancelled,
        };

        self.transition(
            OperationAction::ResolveReconciliation,
            &[OperationStatus::NeedsReconciliation],
            target,
        )
    }

    fn transition(
        &mut self,
        action: OperationAction,
        allowed_from: &[OperationStatus],
        target: OperationStatus,
    ) -> Result<Revision, DomainError> {
        if !allowed_from.contains(&self.status) {
            return Err(self.invalid_transition(action));
        }

        // Compute the next revision before changing state so overflow cannot
        // leave the aggregate partially transitioned.
        let next_revision = self.revision.next()?;
        self.status = target;
        self.revision = next_revision;

        Ok(next_revision)
    }

    fn invalid_transition(&self, action: OperationAction) -> DomainError {
        DomainError::InvalidOperationTransition {
            status: self.status,
            action,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        CancelRequestResult, Operation, OperationAction, OperationStatus, ReconciliationOutcome,
    };
    use crate::{DomainError, EntityId};

    fn operation() -> Operation {
        Operation::queued(EntityId::new("operation-1").expect("valid operation ID"))
    }

    #[test]
    fn new_operation_starts_queued_at_revision_one() {
        let operation = operation();

        assert_eq!(operation.status(), OperationStatus::Queued);
        assert_eq!(operation.revision().get(), 1);
        assert_eq!(operation.id().as_str(), "operation-1");
        assert!(operation.status().is_active());
        assert!(!operation.status().is_final());
    }

    #[test]
    fn queued_operation_can_be_cancelled_without_starting_a_worker() {
        let mut operation = operation();

        assert_eq!(
            operation.request_cancel(),
            Ok(CancelRequestResult::CancelledBeforeStart)
        );
        assert_eq!(operation.status(), OperationStatus::Cancelled);
        assert_eq!(operation.revision().get(), 2);
        assert!(operation.status().is_final());
    }

    #[test]
    fn running_operation_uses_cooperative_cancellation() {
        let mut operation = operation();
        operation.start().expect("queued operation can start");

        assert_eq!(
            operation.request_cancel(),
            Ok(CancelRequestResult::CancellationRequested)
        );
        assert_eq!(operation.status(), OperationStatus::Cancelling);
        assert_eq!(operation.revision().get(), 3);

        assert_eq!(
            operation.request_cancel(),
            Ok(CancelRequestResult::AlreadyCancelling)
        );
        assert_eq!(
            operation.revision().get(),
            3,
            "repeated cancellation must be idempotent"
        );

        operation
            .acknowledge_cancelled()
            .expect("worker confirms a safe cancellation boundary");
        assert_eq!(operation.status(), OperationStatus::Cancelled);
        assert_eq!(operation.revision().get(), 4);
    }

    #[test]
    fn completed_work_wins_if_it_crosses_the_boundary_before_cancel_observation() {
        let mut operation = operation();
        operation.start().expect("queued operation can start");
        operation
            .request_cancel()
            .expect("cancellation request is accepted");

        operation
            .complete_successfully()
            .expect("the work may already have completed");

        assert_eq!(operation.status(), OperationStatus::Succeeded);
        assert_eq!(operation.revision().get(), 4);
    }

    #[test]
    fn uncertain_side_effect_requires_explicit_reconciliation() {
        let mut operation = operation();
        operation.start().expect("queued operation can start");
        operation
            .require_reconciliation()
            .expect("uncertain side effect must be represented");

        assert_eq!(operation.status(), OperationStatus::NeedsReconciliation);
        assert!(!operation.status().is_active());
        assert!(!operation.status().is_final());

        operation
            .resolve_reconciliation(ReconciliationOutcome::Succeeded)
            .expect("reconciliation establishes the outcome");

        assert_eq!(operation.status(), OperationStatus::Succeeded);
        assert_eq!(operation.revision().get(), 4);
    }

    #[test]
    fn invalid_transition_does_not_mutate_the_operation() {
        let mut operation = operation();
        operation.start().expect("queued operation can start");
        operation
            .complete_successfully()
            .expect("running operation can complete");

        let before = operation.clone();
        let result = operation.start();

        assert_eq!(
            result,
            Err(DomainError::InvalidOperationTransition {
                status: OperationStatus::Succeeded,
                action: OperationAction::Start,
            })
        );
        assert_eq!(operation, before);
    }

    #[test]
    fn final_operation_cannot_be_reopened_or_cancelled() {
        let mut operation = operation();
        operation.start().expect("queued operation can start");
        operation
            .complete_with_failure()
            .expect("running operation can fail");

        assert_eq!(
            operation.request_cancel(),
            Err(DomainError::InvalidOperationTransition {
                status: OperationStatus::Failed,
                action: OperationAction::RequestCancellation,
            })
        );
        assert_eq!(operation.status(), OperationStatus::Failed);
    }
}
