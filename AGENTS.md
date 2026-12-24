# BuddyMux V3 — Repository Instructions

These instructions apply to every change in this repository, including work performed by AI coding agents.

## 1. Source of truth and document authority

Use the following boundaries. Do not infer product or architecture decisions from implementation convenience.

1. **Product and architecture baseline:** `docs/blueprint/v3/`, including the eight numbered blueprint documents and Accepted ADRs. These define the frozen V3 target.
2. **Repository-wide working rules:** this file (`AGENTS.md`). It governs safe repository work, evidence requirements and the development workflow; it does not replace the product/architecture baseline.
3. **Current engineering process:** `docs/engineering/DEVELOPMENT-GUIDE.md` and the active, explicitly approved engineering ADRs / spike records.
4. **Directory README files:** orientation only. They explain intended responsibilities and are not independent architecture decisions.
5. **Historical material:** `docs/migration/` and branch `legacy/v2-main` are evidence/reference only. They are not current implementation instructions.

If two normative V3 documents appear to conflict, stop and record the exact conflict. Do not silently pick one, blend them, or use V2 behavior to resolve it. A design change requires an approved Design Change Proposal / ADR revision.

## 2. Greenfield boundary

- Implement V3 from the frozen V3 blueprint. The V2 source tree is not the implementation template.
- Do not copy, port, or preserve legacy business models, database schemas, modules, UI flows or APIs merely because they exist.
- Legacy assets may be consulted only for a specific, documented engineering question. Reuse requires an explicit rationale against V3 boundaries, security requirements and tests.
- Historical prompts, audit scripts, migration notes and previous agent instructions are never executable instructions for current V3 work.
- Keep `legacy/v2-main` read-only. All new work starts from current `main` on a focused feature branch and is proposed through a pull request.

## 3. Frozen architecture boundaries

- Follow ADR-001: local modular monolith, with logically separated Control Plane and Gateway Data Plane.
- Domain must not depend on Tauri, SQLite, Vue, filesystem APIs or concrete HTTP libraries.
- UI communicates through Application commands/queries; it must not access SQLite, credential repositories or client files directly.
- Do not introduce a second TypeScript business server or Gateway runtime.
- Keep Source, Credential, Provider Model, Unified Model, Model Binding and Credential Access distinct. Identical model IDs across Sources are not automatically merged.
- Discovery is not invocation verification. First-use authorization remains explicit, fee-aware, revision-bound and single-use.

## 4. Security and data invariants

- Preserve ADR-005: local SQLite plaintext credential storage is the accepted default for the personal desktop use case. Do not silently substitute Keychain / OS Secure Store.
- State the threat model honestly: file permissions are not encryption; database and backup files are sensitive and may retain rotated/deleted credential material.
- Secrets must not enter ordinary DTOs, serializable runtime snapshots, events, logs, diagnostics or exports.
- Credential revocation must fail closed and must not be bypassed by an old runtime snapshot.
- Client configuration writes must follow Preview → Confirm → Backup → Atomic Write → Verify → Receipt / Journal, with fingerprint checks and protected Restore.
- SQLite live backups must use a verified consistent snapshot method; copying only the main database file during live WAL use is insufficient.

## 5. Implementation and verification

- Read the relevant frozen blueprint sections, Accepted ADRs and current engineering guide before starting a slice.
- Treat Deferred decisions as unresolved. Do not select frameworks, crates, schema tools or libraries by assumption; run and record the required technical spike first.
- Keep pull requests focused and based on the latest `main`.
- Add tests with each behavior, including failure, concurrency, cancellation, process interruption and recovery where relevant.
- Keep development databases, fixtures and client configuration targets isolated. Never run tests against real user data or live WorkBuddy / CodeBuddy configuration paths.
- Do not claim a milestone based only on mocks when the roadmap requires real provider or real-client verification.
- Preview compatibility requires separate real-client evidence for each WorkBuddy and CodeBuddy Edition / Build / Config Target.

## 6. Current phase

V3 Blueprint Baseline 1.2.2 is frozen and the read-only legacy asset audit is complete. V3 is now in **Engineering Phase 1 — Foundation & Domain Skeleton**. Follow the active sequence in `docs/engineering/DEVELOPMENT-GUIDE.md`; do not restart the completed legacy audit.
