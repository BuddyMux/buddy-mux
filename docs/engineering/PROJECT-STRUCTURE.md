# V3 Project Structure

This is the intended initial layout. It separates responsibilities without pre-committing the implementation to unnecessary crates, services or libraries.

| Path | Responsibility |
|---|---|
| `docs/blueprint/v3/` | Frozen product, UX, architecture, domain, API/IPC, state-machine, security, roadmap and ADR baseline |
| `docs/migration/` | Completed read-only legacy asset audit and future explicitly approved import design |
| `docs/engineering/` | Active engineering guide, project structure, spike records and engineering decisions |
| `contracts/` | Independent source of truth for cross-language IPC contracts; exact schema / generation tool is selected only after the ADR-009 spike |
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

**Important:** this table is a responsibility map, not proof that these projects or crates have been bootstrapped. Directory README files are orientation placeholders only. The Cargo workspace, frontend package, dependency graph and actual test harness are created in Phase 1 after the ADR-009 tool spike.
