//! Concrete adapters for the Ports defined by the V3 architecture.
//!
//! Persistence, filesystem and provider implementations belong here, behind
//! Ports. No adapter is implemented in the foundation bootstrap.
#![forbid(unsafe_code)]

pub mod operation_repository;

pub use operation_repository::FileOperationRepository;
