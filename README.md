# BuddyMux V3

**Local AI Control Plane** — a local-first desktop control plane for managing AI Sources, Credentials, Models, Routing and client integrations.

> **Project status:** Frozen Blueprint Baseline 1.2.2 is the approved product/architecture target. The V2 source history is isolated on `legacy/v2-main`; the current `main` is a parentless V3 implementation history.

## Start here

1. Read [Repository Instructions](AGENTS.md) before making changes.
2. Read the [V3 blueprint index](docs/blueprint/v3/README.md), then the relevant numbered specification and Accepted ADRs.
3. Follow the [V3 Engineering Guide](docs/engineering/DEVELOPMENT-GUIDE.md) for the active phase, technical spikes and implementation gates.
4. Read the [CI policy](docs/engineering/CI-POLICY.md) to understand which changes trigger automated checks.
5. Use the [legacy asset audit](docs/migration/CURRENT-STATE-ASSET-AUDIT.md) only when a specific legacy engineering question requires evidence.

Useful baseline documents:

- [Product requirements](docs/blueprint/v3/01-product-vision-prd.md)
- [System architecture](docs/blueprint/v3/03-system-architecture.md)
- [Domain and data model](docs/blueprint/v3/04-domain-data-model.md)
- [API / IPC contracts](docs/blueprint/v3/05-api-ipc-contracts.md)
- [Implementation roadmap](docs/blueprint/v3/08-implementation-roadmap.md)
- [ADR index](docs/blueprint/v3/ADR-INDEX.md)
- [V3 freeze record](docs/blueprint/v3/V3-FREEZE-RECORD.md)

## Greenfield rules

- V3 is a new implementation, not a V2 refactor. No V2 source files or business models are part of the V3 root.
- The frozen blueprint defines product behavior and architecture; implementation tools and dependency versions are selected only through the engineering process.
- Directory README files describe intended responsibilities. They do not authorize new architecture or dependencies.
- Historical prompts and audit artifacts are preserved under `docs/migration/` for traceability only; they are not active instructions.
- Do not expand the Preview scope or alter an Accepted decision without an approved design change.

## Current implementation state

The repository now has the initial Rust workspace, Tauri Host and Vue desktop shell. It does **not** yet have implemented Source, Credential, Routing, Gateway, SQLite or client-adapter behavior, nor real-client compatibility evidence. The active stage remains Engineering Phase 1 — Foundation & Domain Skeleton.
