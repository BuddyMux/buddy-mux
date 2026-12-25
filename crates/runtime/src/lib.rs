//! Runtime composition boundary.
//!
//! This is the composition root for application services and infrastructure
//! adapters. The desktop host should create one assembly per application
//! profile and share its services rather than opening competing repositories.
#![forbid(unsafe_code)]

use std::path::PathBuf;

use buddymux_application::OperationService;
use buddymux_infrastructure::FileOperationRepository;

pub use buddymux_application::{CancelDisposition, OperationServiceError};
pub use buddymux_domain::{DomainError, EntityId, OperationAction, OperationStatus, Revision};
pub use buddymux_ports::{EventDraft, OperationStoreError};

/// Runtime composition root for the file-backed Operation service.
pub struct RuntimeAssembly {
    operations: OperationService<FileOperationRepository>,
}

impl RuntimeAssembly {
    /// Opens the Operation store for the selected application profile.
    ///
    /// The caller must enforce a single application process per profile,
    /// as the file adapter is a single-writer technical-preview implementation.
    pub fn open(path: impl Into<PathBuf>) -> Self {
        let repository = FileOperationRepository::new(path);
        Self {
            operations: OperationService::new(repository),
        }
    }

    /// Returns the application service backed by this runtime's shared store.
    pub fn operations(&self) -> &OperationService<FileOperationRepository> {
        &self.operations
    }
}

/// Re-export the stable application error type used by runtime command adapters.
pub type RuntimeOperationError = OperationServiceError;

/// Stable persistence error exposed by the runtime boundary.
pub type RuntimeOperationStoreError = OperationStoreError;
