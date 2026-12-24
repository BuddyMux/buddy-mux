# Infrastructure

Concrete implementations of Ports: SQLite repositories and migrations, credential persistence, platform filesystem operations, and client configuration transaction primitives.

Implement ADR-005 and ADR-008 explicitly. File permissions do not equal encryption; consistent SQLite backup/restore must be verified.
