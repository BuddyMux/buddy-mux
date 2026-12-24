# Repository Working Rules

## Authority and scope
- The authoritative product and architecture baseline is `docs/blueprint/v3/`.
- The legacy codebase is retained on `legacy/v2-main`. Do not import legacy business models merely to save implementation time.
- Read the relevant blueprint sections and Accepted ADRs before implementing a slice.
- Deferred items remain deferred. Do not expand the Preview scope without an approved design change.

## Architecture boundaries
- Follow ADR-001: modular monolith, explicit Ports and Adapters, logically separate Control Plane and Gateway Data Plane.
- Domain must not depend on Tauri, SQLite, Vue, or concrete HTTP libraries.
- UI communicates through Application commands/queries; it must not access SQLite, credential repositories, or client files directly.
- Do not introduce a second TypeScript business server or gateway runtime.

## Security and data
- The accepted ADR-005 decision is local SQLite plaintext credential storage for the personal desktop use case. Do not substitute Keychain/OS Secure Store as the default.
- Be explicit: file permissions are not encryption. Database and backup files are sensitive and may retain old credential material.
- Secrets must not enter ordinary DTOs, serializable runtime snapshots, events, logs or diagnostics.
- Credential revocation must fail closed and must not be bypassed by an old runtime snapshot.
- Client configuration writes require the full Preview → Confirm → Backup → Atomic Write → Verify → Receipt / Journal flow, with reconciliation and protected Restore.

## Routing and verification
- Keep Source, Credential, Provider Model, Unified Model, Model Binding and Credential Access distinct.
- Identical model IDs from different Sources are not automatically the same logical model.
- Discovery does not imply successful invocation.
- First-use authorization must be explicit, fee-aware, revision-bound and consumed atomically before an upstream attempt.
- Preview compatibility claims require separate real-client evidence for WorkBuddy and CodeBuddy Edition / Build / Config Target.

## Engineering process
- Keep pull requests focused and based on the current `main`.
- Add tests with each behavior; include failure, concurrency, cancellation and recovery cases where relevant.
- Do not mark a milestone complete based only on mocks when the roadmap requires real-client verification.
- Do not modify user databases or client configuration during development tests; use isolated fixtures and paths.
- Any proposed change to a frozen decision must be submitted as a Design Change Proposal / ADR revision before implementation.
