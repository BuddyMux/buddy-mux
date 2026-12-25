//! Outbound and inbound abstraction boundaries for application use cases.
//!
//! Ports may depend on Domain types. They must not depend on concrete
//! Infrastructure adapters or desktop framework APIs.
#![forbid(unsafe_code)]

pub mod operation_repository;

pub use operation_repository::{
    EventDraft, OperationRepository, OperationStoreError, StoredOperation, StoredOperationEvent,
};
