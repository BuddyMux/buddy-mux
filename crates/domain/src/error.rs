use std::fmt::{Display, Formatter};

use crate::operation::{OperationAction, OperationStatus};

/// Failures caused by violated domain invariants.
///
/// These errors are internal domain facts. Application / IPC layers must map
/// them to approved stable error codes and safe messages; do not serialize
/// their Debug representation directly to the UI.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DomainError {
    /// An identifier must contain at least one non-whitespace character.
    EmptyIdentifier,
    /// Revisions are one-based; zero is not a valid persisted revision.
    ZeroRevision,
    /// A monotonic revision reached the integer limit.
    RevisionOverflow,
    /// An operation action is not valid from its current state.
    InvalidOperationTransition {
        status: OperationStatus,
        action: OperationAction,
    },
}

impl Display for DomainError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::EmptyIdentifier => formatter.write_str("entity identifier must not be empty"),
            Self::ZeroRevision => formatter.write_str("revision must be greater than zero"),
            Self::RevisionOverflow => formatter.write_str("revision counter overflowed"),
            Self::InvalidOperationTransition { status, action } => {
                write!(
                    formatter,
                    "operation action {action:?} is invalid while status is {status:?}"
                )
            }
        }
    }
}

impl std::error::Error for DomainError {}
