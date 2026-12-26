//! Concrete adapters for the Ports defined by the V3 architecture.
#![forbid(unsafe_code)]

pub mod operation_repository;
pub mod sqlite_operation_repository;

pub use operation_repository::FileOperationRepository;
pub use sqlite_operation_repository::SqliteOperationRepository;
