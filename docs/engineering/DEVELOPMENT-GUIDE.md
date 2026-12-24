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

The old audit prompt is retained in `docs/migration/archive/` solely to explain how the completed audit was performed. It is not a current task instruction.

## 3. Phase 1 sequence

### Slice 1A — Repository guardrails

- Clarify the authority of instructions, blueprints, engineering notes and historical documents.
- Establish PR-based contribution and review expectations.
- Add minimal CI for the tools that actually exist; do not add speculative build steps for nonexistent projects.

### Slice 1B — IPC contract tool spike (ADR-009)

Before creating Tauri commands, Rust DTOs or Vue bindings:

1. Prototype the same representative contract shapes in a single source under `contracts/`.
2. Generate both Rust and TypeScript outputs from that source, or prove an automated conformance approach that prevents drift.
3. Include object DTOs, optional versus nullable fields, string enums, tagged unions, maps/unknown JSON, renamed fields, nested references, error envelopes and event payloads.
4. Verify generated Rust compiles and generated TypeScript type-checks.
5. Verify deterministic generation: a second generation run produces no diff.
6. Record unsupported schema constructs and an explicit policy for them.
7. Select tools and versions only after the spike passes; update ADR-009 and this guide with the result.

The contract source must remain independent of Tauri command handlers and UI implementation. A framework that only exports TypeScript from Rust may be useful as an adapter, but it does not by itself satisfy the blueprint's independent `contracts/` source requirement.

### Slice 1C — Workspace bootstrap

Only after Slice 1B has a recorded result:

- Create the Cargo workspace and the minimal Tauri Host / Vue UI shells.
- Keep Domain independent of Tauri, SQLite and concrete HTTP libraries.
- Introduce only the dependencies required by the approved spike and workspace.
- Add format, lint, test, type-check and generated-contract drift checks to PR CI.
- Keep the app launch path and test path separate from all real user databases and client configuration paths.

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
