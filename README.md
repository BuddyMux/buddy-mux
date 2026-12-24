# BuddyMux V3

**Local AI Control Plane** — a local-first desktop control plane for managing AI Sources, Credentials, Models, Routing and client integrations.

> **Project status:** V3 Blueprint Baseline 1.2.2 is formally frozen. This repository root is the clean V3 implementation starting point. The legacy V2 source history is retained separately in `legacy/v2-main`.

## Start here

- [Frozen V3 blueprint](docs/blueprint/v3/README.md)
- [Product requirements](docs/blueprint/v3/01-product-vision-prd.md)
- [System architecture](docs/blueprint/v3/03-system-architecture.md)
- [Domain and data model](docs/blueprint/v3/04-domain-data-model.md)
- [API / IPC contracts](docs/blueprint/v3/05-api-ipc-contracts.md)
- [Implementation roadmap](docs/blueprint/v3/08-implementation-roadmap.md)
- [ADR index](docs/blueprint/v3/ADR-INDEX.md)
- [V3 freeze record](docs/blueprint/v3/V3-FREEZE-RECORD.md)
- [Legacy asset audit](docs/migration/CURRENT-STATE-ASSET-AUDIT.md)

## Repository principles

1. **Greenfield implementation.** The legacy code is historical evidence and a source of selectively reusable engineering ideas, not an architectural template.
2. **Frozen design first.** Implement the accepted V3 baseline. A design change requires a separate proposal and approved ADR/document revision.
3. **Modular monolith.** Keep Domain independent from Tauri, SQLite and concrete HTTP libraries. Control Plane and Gateway Data Plane are logically separated without requiring microservices.
4. **One runtime path.** The intended desktop runtime is Tauri + Rust Host + Vue/TypeScript UI. Do not introduce parallel TypeScript server/gateway business cores.
5. **Security semantics are product behavior.** Never serialize Secrets into normal DTOs, events, logs or diagnostic exports. Preserve the accepted local SQLite plaintext-storage decision; do not silently reintroduce Keychain as the default.
6. **Evidence over assumptions.** Discovery is not invocation verification. WorkBuddy and CodeBuddy are independent Config Targets and require separate real-client evidence.

## Current implementation state

The initial V3 root contains the frozen design documentation, the read-only legacy audit and engineering boundaries. It does **not** claim that V3 code, database migrations, client adapters or real-client compatibility tests have been implemented.
