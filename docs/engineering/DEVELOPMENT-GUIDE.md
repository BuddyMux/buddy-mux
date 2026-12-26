# V3 Engineering Guide

> Status: active execution guide; current implementation baseline includes PRs #24–#30.
> Product / architecture baseline: Blueprint 1.2.2 as subsequently amended by accepted PR #21 and PR #30 normative changes.
> Current repository baseline checked: `f98053e`.

## 1. What is authoritative

- Product behavior, domain invariants, module boundaries and Preview gates come from `docs/blueprint/v3/01`–`08` and its Accepted ADRs.
- `AGENTS.md` defines repository work rules and safety boundaries.
- This guide sequences engineering work; it does not supersede the frozen blueprint.
- Directory `README.md` files are navigation aids only. A placeholder is not proof that a crate, app, script or test harness exists.
- `docs/migration/` and `legacy/v2-main` contain historical evidence only. Never treat an old prompt or audit recipe as a current work order.

If normative sources conflict, stop and report the exact passages. Do not resolve conflicts through intuition or legacy implementation behavior.

## 2. PR #24–#30 implementation status

Status words distinguish code from contract work: **Implemented** means the named slice exists in the repository; it does not imply the product workflow or full Blueprint surface is complete. **Partial** means only the explicitly listed slice is present. **Not implemented** means no runtime path is present. **Decision pending** means implementation must not invent semantics.

| PR | Status | Verified scope and remaining boundary |
|---|---|---|
| #24 Application lifecycle + repository Port | **Partial — implemented** | `OperationService` implements create/get/transitions/cancel and revision checks; `OperationRepository` defines atomic state/sequence/outbox commit. No production adapter or delivery is part of this PR. |
| #25 durable snapshot/outbox | **Partial — implemented** | Single-writer JSON file adapter persists Operation snapshot, sequence and outbox atomically for one application process. No SQLite migration, multi-process coordination, replay, delivery or retention guarantee. |
| #26 Operation query/cancel contract | **Partial — implemented** | `operations.get` / `operations.cancel` DTO schemas and `OperationView` are specified. `operations.list` paging/filter and `getResult` are not included. |
| #27 Operation errors | **Partial — implemented** | Operation error codes/mapping and contract checks exist for currently reachable errors. This is not a complete mapping for every Blueprint AppError code. |
| #28 Tauri commands | **Partial — implemented** | Desktop registers `operations.get` / `operations.cancel` over one shared runtime. No general command inventory, worker/executor, event transport or UI workflow. |
| #29 Vue adapter | **Partial — implemented** | Typed adapter and tests wrap get/cancel. No Operation screen, polling or event subscription. |
| #30 capability enrichment | **Decision + contract/schema implemented; runtime not implemented** | ADR-012, Blueprint 05 and capability query/settings DTOs define the behavior. No external lookup/cache, Provider ingestion integration, persistence, settings handlers or capability editing runtime exists. |

Also implemented on the current baseline: `contracts/v1/` has common, query, event and Operation schemas; locked Cargo/pnpm lockfiles are present. Production-wide DTO generation and runtime validation at both IPC boundaries are **not implemented**; ADR-009 tool choice remains **Deferred**.

The old audit prompt remains in `docs/migration/archive/` solely as historical evidence, not a current task instruction.

## 3. Current engineering gates

### Slice A — Repository guardrails and reproducibility

- The initial workspace, Tauri Host and Vue shell exist; lockfiles are checked in. Continue to run validation according to [CI-POLICY.md](CI-POLICY.md).
- The earlier Foundation workflow passed its recorded Ubuntu checks. Do not treat that historical run as evidence for later PRs; cite the relevant PR/CI run for each new implementation.
- macOS packaging / DMG validation remains a separate manual gate. No signing, notarization or real-client compatibility is implied.

### Slice B — IPC production contract coverage (ADR-009 tooling)

**Status: partial contract foundation; complete production contract adoption remains open.**

- `contracts/v1/common.schema.json`, `queries.schema.json`, `events.schema.json` and `operations.schema.json` are present and structurally checked by `pnpm check:contracts`.
- Operation get/cancel has schemas and a Rust command implementation. Capability query shapes/settings are schema-only; most Blueprint commands, mutation DTOs and handlers do not exist.
- Event envelope and event payload schema definitions exist, but there is no production event publisher/subscriber or UI event consumer. The Operation outbox stores records but does not deliver/replay them.
- Blueprint 05 / ADR-009 now define the cross-cutting distinction between expectedRevision, idempotencyKey and operationId, plus omitted/null/empty patch semantics and cursor invariants. The exact per-command revision/idempotency matrix, pagination/filter fields, several required/optional/null rules, complete error mapping and runtime validation remain open. See [IPC-CONTRACT-INVENTORY.md](IPC-CONTRACT-INVENTORY.md).
- Do not claim generated Rust/TypeScript DTOs: the current UI Operation types are hand-maintained and checked against the JSON Schema by tests. ADR-009 tool selection remains Deferred; the isolated spike remains evidence only.

Production-wide contract adoption is not a single completed gate. Keep each area classified independently and implement only after its normative contract is complete; do not block the already implemented Operation slice on unrelated Source/Credential/Gateway contracts. The normative closure does not authorize production DTO generation: ADR-009 tooling remains Deferred, and each command still needs a field-complete request/response/error matrix before generation.

### Slice C — Domain, Application and persistence

**Status: Operation vertical slice implemented; general product domain remains unimplemented.**

- Domain contains pure `EntityId`, checked `Revision` and the Operation lifecycle aggregate.
- Ports/Application implement the Operation repository boundary and lifecycle orchestration; Infrastructure/Runtime implement and compose the single-writer JSON snapshot adapter.
- There is no SQLite Operation store, Source/Credential/Model/Route domain, general Provider/Client adapters or product workflow yet. ADR-005’s credential storage decision is not replaced by the Operation JSON adapter.
- Keep Domain independent of Tauri, storage and concrete network libraries; keep the runtime's single-process limitation explicit.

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
