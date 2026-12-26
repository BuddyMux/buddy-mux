# V3 Project Structure

This is the V3 responsibility map, originally drafted for the initial layout. It separates concerns without requiring unnecessary crates, services or libraries. The current implementation baseline is `f98053e`; see [DEVELOPMENT-GUIDE.md](DEVELOPMENT-GUIDE.md) and [IPC-CONTRACT-INVENTORY.md](IPC-CONTRACT-INVENTORY.md) for verified runtime and contract coverage.

| Path | Responsibility |
|---|---|
| `docs/blueprint/v3/` | Frozen product, UX, architecture, domain, API/IPC, state-machine, security, roadmap and ADR baseline |
| `docs/migration/` | Completed read-only legacy asset audit and future explicitly approved import design |
| `docs/engineering/` | Active engineering guide, project structure, spike records and engineering decisions |
| `contracts/` | Production JSON Schemas under `contracts/v1/` plus the isolated ADR-009 spike under `contracts/spikes/`; production DTO generation/tooling remains Deferred |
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

**Current status:** the Cargo workspace, frontend package, Tauri Host, dependency graph and test harness exist. The Domain/Application/Ports/Infrastructure/Runtime layers include an Operation vertical slice through PR #29; Infrastructure uses a single-writer JSON snapshot adapter, and the desktop exposes only `operations.get` / `operations.cancel`. This does not imply the Blueprint-wide product workflows, SQLite persistence, event delivery or production-wide generated DTOs exist. Directory README files remain orientation aids; see the linked status inventories above.
