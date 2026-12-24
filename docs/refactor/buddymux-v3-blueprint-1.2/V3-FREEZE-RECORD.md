# BuddyMux V3 — Blueprint Freeze Record

- Status: **Frozen**
- Frozen on: 2026-12-24
- Baseline: **Frozen Blueprint Baseline 1.2.2**
- Source commit before freeze record: `e905efcc9de66b87f78485fd1df1f4e912d8579f`
- Product/architecture decision source: Review Revision 1.2.1, with the roadmap and audit-handoff consistency corrections merged in PR #2.

## Scope of the freeze

The frozen baseline covers:

1. Product positioning, target users, first-preview scope and explicit non-goals.
2. Information architecture and UX structure.
3. Modular-monolith architecture and Control Plane / Data Plane boundaries.
4. Domain entities, relationships, revisions and invariants.
5. Application API / IPC contracts.
6. Critical sequences, state machines, concurrency and recovery semantics.
7. Security, privacy, secret handling, backup and client-config write protections.
8. Accepted ADRs and the implementation roadmap, including milestone and Preview acceptance gates.

## Explicitly not claimed by this freeze

- No implementation is claimed to be complete.
- No Rust crate, HTTP client, ORM or frontend state library is claimed as finally selected where the blueprint leaves it to a technical spike.
- WorkBuddy and CodeBuddy compatibility is not claimed until each separately identified Edition / Build / Config Target passes its real-client tests.
- Deferred protocols, platforms and features remain out of the initial Preview scope.

## Change control

The legacy repository implementation is evidence for the subsequent asset audit, not authority over the target design. The read-only audit may classify assets as Adopt / Wrap / Rewrite / Drop but may not rewrite this frozen baseline. Any proposed target-design change must be submitted separately as a Design Change Proposal and/or ADR revision and approved by the product/architecture owner before adoption.

## Next step

Run the read-only current-state asset audit described in `LOCAL-AGENT-AUDIT-PROMPT.md`. The audit report is the only permitted file change during that audit; implementation, data migration, automated repair and client configuration changes are prohibited in that phase.
