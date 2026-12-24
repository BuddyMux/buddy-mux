//! Runtime composition boundary.
//!
//! The composition root will wire Application services to Infrastructure
//! adapters. This marker exists only to establish the workspace boundary.
#![forbid(unsafe_code)]

/// Marker for the not-yet-implemented runtime composition root.
pub struct RuntimeAssembly;
