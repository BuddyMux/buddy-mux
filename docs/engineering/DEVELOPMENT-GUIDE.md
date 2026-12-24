# V3 Engineering Guide

> Status: active execution guide for Engineering Phase 1 — Foundation & Domain Skeleton.  
> Product / architecture baseline: Frozen Blueprint Baseline 1.2.2.

## 1. What is authoritative

- Product behavior, domain invariants, module boundaries and Preview gates come from `docs/blueprint/v3/01`–`08` and its Accepted ADRs.
- `AGENTS.md` defines repository work rules and safety boundaries.
- This guide sequences engineering work; it does not supersede the frozen blueprint.
- Directory `README.md` files are navigation aids only. A placeholder is not proof that a crate, app, script or test harness exists.
- `docs/migration/` and `legacy/v2-main` contain historical evidence only. Never treat an old prompt or audit recipe as a current work order.

If normative sources conflict, stop and report the exact passages. Do not resolve conflicts through intuition or legacy implementation behavior.

## 2. Completed gates

- V3 product and architecture baseline frozen at 1.2.2.
- Read-only legacy asset audit completed and retained at `docs/migration/CURRENT-STATE-ASSET-AUDIT.md`.
- V3 `main` begins at an orphan root; the V2 commit history is isolated on `legacy/v2-main`.
- No V3 application/runtime code is claimed to exist yet.
- ADR-009 representative contract spike completed in PR #6; see `contracts/spikes/adr-009/README.md`. Its tested candidate passed GitHub Actions, but formal production tool selection remains Deferred pending the full contract inventory and engineering checks.

The old audit prompt is retained in `docs/migration/archive/` solely to explain how the completed audit was performed. It is not a current task instruction.

## 3. Phase 1 sequence

### Slice 1A — Repository guardrails

- Clarify the authority of instructions, blueprints, engineering notes and historical documents.
- Establish PR-based contribution and review expectations.
- Add minimal CI for the tools that actually exist; do not add speculative build steps for nonexistent projects.

### Slice 1B — IPC contract tool spike (ADR-009)

**Status: representative spike passed; production contract adoption remains a gated task.**

The candidate tested in `contracts/spikes/adr-009/` is JSON Schema Draft-07 → Typify Rust types + json-schema-to-typescript declarations, with Rust `jsonschema` and TypeScript Ajv runtime validators. The spike verified generation, strict TS checking, repeat-generation determinism, representative validation cases and Rust Serde round trips.

Do not promote the spike fixture into production contracts or copy its direct dependency pins into the production workspace without completing these checks:

1. Inventory every frozen API / IPC Command, Query, request/response DTO, stable error envelope, event and event payload from blueprint document 05 and ADR-009.
2. Map each field's required / optional / nullable / default / rename / unknown-field behavior explicitly. In particular, preserve missing versus explicit null for Patch contracts.
3. Define the permitted JSON Schema subset and fail CI on unsupported schema constructs.
4. Verify arbitrary JSON values, extension maps, nested references, all tagged unions and unknown-field round trips for the actual inventory.
5. Generate Rust and TypeScript outputs from the production contract source, run Rust compilation / TS strict checking, and verify a second generation leaves no diff.
6. Keep runtime schema validation at both IPC boundaries; generated DTOs alone do not enforce every JSON Schema assertion.
7. Add production lockfiles and document dependency update policy only after the supported toolchain is selected.
8. Review startup/compile/runtime cost and confirm the Rust validator can be constructed once and reused rather than recompiled for every command.

Only after the production contract inventory and evidence above are recorded may ADR-009 be revised from Deferred to an Accepted implementation-tool decision.

### Slice 1C — Workspace bootstrap

After the repository-entrypoint cleanup is merged and the ADR-009 production contract gate is either completed or explicitly scoped as the next dependent sub-slice:

- Create the Cargo workspace and minimal Tauri Host / Vue UI shells.
- Keep Domain independent of Tauri, SQLite and concrete HTTP libraries.
- Keep generated IPC contracts in the independent `contracts/` source; application handlers must consume generated DTOs rather than creating parallel hand-maintained types.
- Introduce only dependencies justified by the recorded engineering decisions; include lockfiles.
- Add format, lint, test, type-check, schema-validation and generated-contract drift checks to PR CI.
- Keep app launch and test paths isolated from all real user databases and client configuration paths.

### Slice 1D — Domain and application skeleton

- Establish Domain / Application / Ports boundaries and dependency tests.
- Add the minimal error, ID, revision, operation and event primitives defined by the frozen contracts.
- Prove Domain tests run without Tauri or SQLite.
- Add SQLite only behind Infrastructure Ports, with migrations and isolated fixtures.
- Do not start Source/Credential/Gateway feature work until the skeleton boundaries are executable and tested.

## 4. Engineering acceptance rules

A slice is complete only when all of the following are true:

- Its purpose and scope map to a roadmap item and relevant frozen contract.
- Dependency direction is enforced by code or tests, not only described in Markdown.
- Tests cover success and important failure / race / cancellation / recovery paths.
- Formatting, linting, tests, type checks and code-generation drift checks pass in CI.
- No real user database, credential or client configuration is touched.
- Documentation states what was verified and what remains unknown.

## 5. Pull request policy

- Start from latest `main`; use a focused branch and a pull request.
- Do not commit implementation work directly to `main`.
- PR descriptions must separate implemented behavior, tests actually run, evidence still missing and follow-up risks.
- Never describe a planned adapter, mock or placeholder as real-client compatibility.
