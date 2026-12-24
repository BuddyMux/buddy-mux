//! Pure BuddyMux domain model.
//!
//! This crate owns business invariants and state transitions only. It must
//! remain independent of Tauri, persistence, filesystem APIs, network clients,
//! clocks and UI concerns.
//!
//! Domain types are not automatically IPC DTOs. Their wire representation is
//! defined later by the production contracts.
#![forbid(unsafe_code)]

pub mod error;
pub mod identity;
pub mod operation;
pub mod revision;

pub use error::DomainError;
pub use identity::EntityId;
pub use operation::{
    CancelRequestResult, Operation, OperationAction, OperationStatus,
    ReconciliationOutcome,
};
pub use revision::Revision;
