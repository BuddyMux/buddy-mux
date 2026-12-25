//! Application use cases and orchestration.
//!
//! This crate coordinates Domain rules through Ports. It must not depend on
//! Tauri, SQLite, filesystem APIs or concrete HTTP clients.
#![forbid(unsafe_code)]

pub mod operation;

pub use operation::{CancelDisposition, OperationService, OperationServiceError};
