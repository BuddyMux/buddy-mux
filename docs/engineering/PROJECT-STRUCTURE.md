# V3 Project Structure

This is the intended initial layout. It separates responsibilities without pre-committing the implementation to unnecessary crates, services or libraries.

| Path | Responsibility |
|---|---|
| `docs/blueprint/v3/` | Complete frozen product, UX, architecture, domain, API/IPC, state-machine, security, roadmap and ADR documentation |
| `docs/migration/` | Read-only legacy asset audit and future import design |
| `docs/engineering/` | Development conventions, repository structure and engineering plans |
| `contracts/` | Future single source of truth for cross-language contracts; exact schema/generation tool remains a technical spike under ADR-009 |
| `apps/desktop/ui/` | Vue + TypeScript presentation layer |
| `apps/desktop/src-tauri/` | Tauri Host, IPC registration and application bootstrap |
| `crates/domain/` | Pure domain entities, invariants and state transitions |
| `crates/application/` | Use cases, operations, authorization and transaction orchestration |
| `crates/ports/` | Repository, Provider Driver, Gateway Runtime, Client Adapter, Clock and ID interfaces |
| `crates/infrastructure/` | SQLite, filesystem and platform-specific Port implementations |
| `crates/runtime/` | Gateway runtime and desktop runtime assembly |
| `tests/contract/` | Contract and adapter conformance tests |
| `tests/integration/` | Cross-module integration and recovery tests |
| `tests/fixtures/` | Deterministic test fixtures; never real user data |
| `scripts/` | Development isolation, checks and release tooling |

The directories are documentation placeholders at this stage. Crate boundaries may be adjusted after dependency spikes, but Domain dependency rules and the product-level module boundaries are not optional.
