//! Runtime composition boundary.
#![forbid(unsafe_code)]

use buddymux_application::OperationService;
use buddymux_infrastructure::SqliteOperationRepository;
use std::path::PathBuf;

pub use buddymux_application::{CancelDisposition, OperationServiceError};
pub use buddymux_domain::{DomainError, EntityId, OperationAction, OperationStatus, Revision};
pub use buddymux_ports::{EventDraft, OperationStoreError};

/// Runtime composition root for the SQLite-backed Operation service.
pub struct RuntimeAssembly {
    operations: OperationService<SqliteOperationRepository>,
}

impl RuntimeAssembly {
    /// Opens the SQLite store lazily; initialization errors surface on first use.
    pub fn open(path: impl Into<PathBuf>) -> Self {
        Self {
            operations: OperationService::new(SqliteOperationRepository::new(path)),
        }
    }
    pub fn operations(&self) -> &OperationService<SqliteOperationRepository> {
        &self.operations
    }
}
pub type RuntimeOperationError = OperationServiceError;
pub type RuntimeOperationStoreError = OperationStoreError;
