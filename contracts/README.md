# Contracts

The production contract source lives under `contracts/v1/`. Versioned JSON Schema files are the canonical language-neutral definitions; Rust and TypeScript consumers must not create parallel hand-maintained DTOs.

## Current status

- `v1/common.schema.json` establishes shared primitives and envelope building blocks: IDs, revisions, public OperationStatus, AppError codes/details, Result, OperationRef, cancellation disposition, SafeJsonValue and the required event envelope base.
- This is an incremental contract foundation, **not yet a complete releasable IPC contract**. Command-specific request/response schemas, every query DTO, the complete discriminated event union and all payload DTOs still need to be added before production IPC handlers consume it.
- The normative inventory and field semantics remain in Blueprint 05. If a field cannot be grounded there or in an owner-accepted decision, leave it unresolved rather than inventing a wire shape.

## Source and tooling policy

ADR-009's schema/toolchain selection remains Deferred. The isolated `spikes/adr-009/` experiment is evidence, not an adopted production dependency policy. Before generating bindings, the implementation PR must record the selected supported JSON Schema subset, runtime validation requirements, generated-code reproducibility, dependency/lockfile policy and CI checks.

Generated DTOs are transport representations only. They do not replace runtime schema validation for constraints that the Rust generator cannot encode in Serde types.

## Rules

1. Every contract version is immutable once released; breaking semantics require a new version and migration plan.
2. Event envelopes require `contractVersion`, `eventId`, `occurredAt`, `subject`, positive per-subject `sequence`, `eventType` and typed `payload`.
3. `subjectRevision` is included only for revisioned subjects; it is not interchangeable with `sequence`.
4. `expectedRevision`, `idempotencyKey` and `operationId` are distinct.
5. AppError details are closed and code-specific. Dynamic JSON is restricted to explicitly declared SafeJsonValue fields and must be bounded by runtime policy; numeric limits remain deferred.
6. Do not put secrets, authorization headers, raw provider bodies, full prompts/responses or unredacted private paths in contracts.
7. Unknown event versions/types must be safely ignored and cause authoritative re-query/resynchronization when the affected subject can be identified.

## Validation

Run `node scripts/check-contract-schemas.mjs` from the repository root to parse and perform structural checks on the checked-in schema files. Full Rust/TypeScript generation and semantic conformance tests are introduced only after the production schema inventory is field-complete.
