# ADR-009 contract-source spike

Status: **Evaluation prototype — not an accepted production toolchain decision.**

## Question

Can one independently maintained contract source generate usable Rust and TypeScript types, while preserving the semantics needed by BuddyMux IPC and events?

## Candidate under test

- Canonical source: JSON Schema Draft-07.
- Rust type generation: Typify 0.11.0.
- Rust optional/null helpers: json-serde 1.1.1.
- TypeScript declarations: json-schema-to-typescript 16.0.0.
- TypeScript runtime schema validation: Ajv 8.20.0 plus ajv-formats 3.0.1.
- Rust runtime schema validation: jsonschema 0.64.1, with HTTP/file reference resolution disabled for this local schema fixture.

JSON Schema is language-neutral and can be validated independently. Ajv's format checks are supplied separately by ajv-formats. See https://ajv.js.org/json-schema and https://ajv.js.org/packages/ajv-formats.html.

Typify generates Rust types from JSON Schema and uses Serde support for several constraints, including tested string length bounds. This spike tests its behavior rather than assuming every JSON Schema keyword is enforced. See https://docs.rs/typify/latest/typify/ and https://docs.rs/json-serde/latest/json_serde/.

The Rust jsonschema crate provides automatic draft detection through `validator_for` and supports draft-07. The spike compiles a reusable validator from the same checked-in schema used by Typify. Remote-reference features are disabled in the direct dependency because this contract is local and must not fetch schemas over the network. See https://docs.rs/jsonschema/latest/jsonschema/fn.validator_for.html and https://docs.rs/crate/jsonschema/0.63.1.

json-schema-to-typescript provides a CLI (json2ts) and compiles JSON Schema to TypeScript declarations. See https://github.com/bcherny/json-schema-to-typescript.

## Coverage in this fixture

The schema includes:
- required and optional fields;
- optional-plus-nullable properties modelled through a named, referenced oneOf type with an explicit null branch;
- a string enum;
- a oneOf event payload with literal kind discriminators;
- nested $ref definitions;
- typed extension maps and JSON-valued dynamic maps;
- additionalProperties: false;
- scalar constraints (minLength, minimum, maximum, format).

Tests exercise two event variants, object and null branches of a nullable union, absent-versus-null preservation, accepted and rejected enum/discriminator values, unknown envelope properties, numeric bounds, date-time format validation, generated TypeScript assignments, Rust Serde round trips, and rejection of null for a non-nullable optional map.

## CI findings from the current experiment

The latest completed GitHub Actions run (#9) verifies:
- TypeScript declarations generate successfully and pass strict type-checking.
- TypeScript generation is deterministic: two consecutive generations from the same schema produce identical output.
- Ajv accepts both event variants and both subject branches, and rejects invalid discriminators, enums, unknown envelope properties, invalid date-time values and numeric bounds.
- Typify-generated Rust types compile and pass Serde round-trip tests for both event variants, the nullable object's object/null branches, and absent-versus-explicit-null semantics.
- The Rust jsonschema validator compiles from the same Draft-07 file and rejects a value above the maximum and an invalid date-time format; the valid maximum value passes.
- Two inline nullable schema shapes (`type: [object, null]` and inline `oneOf`) collapsed explicit null in the Rust round trip. A named `$ref` to a `oneOf` definition with a distinct null branch passed the same test.
- Typify enforced the tested `minLength` constraint, but the generated Rust type accepted a value above the schema's numeric maximum. Runtime validation is therefore required even when generated DTO deserialization succeeds.

The successful run contains 7 Rust tests and the TypeScript generation, deterministic-output, Ajv validation and strict type-check steps.

## Important limits and unresolved questions

1. **JSON Schema is a validation language, not a perfect type-generation language.** Passing this fixture does not prove arbitrary schemas can be mapped. Adopt a deliberately small supported schema subset and reject unsupported constructs in CI.
2. **Generated DTOs are not a replacement for runtime validation.** Typify enforces some constraints through generated Serde code, but not all constraints map to Rust types. The canonical schema validator must remain authoritative for all schema assertions that affect acceptance.
3. **Optional-plus-nullable fields require a specific schema pattern.** For this candidate, use a named `$ref` to a `oneOf` definition with an explicit null branch. Inline multi-type and inline oneOf forms failed the absent-versus-null round-trip test. The pattern must be kept under regression tests.
4. **Open objects and unknown fields must be designed per DTO.** A Rust struct with ignored unknown fields is not equivalent to a TypeScript index signature. Do not rely on generated types alone to preserve unmodeled values across round trips.
5. **The spike pins direct tool versions but does not yet establish production lockfiles or workspace dependency policy.** Those belong to the selected implementation strategy after the experiment.

## Run locally

Node.js 22.19+:
    npm install --no-package-lock --ignore-scripts
    npm test

Rust stable:
    cargo test --manifest-path rust/Cargo.toml

The GitHub Actions workflow runs both checks on changes to this spike.

## Decision status

This experiment demonstrates that the candidate chain can generate both language types and that Rust and TypeScript runtime validators can enforce the tested subset from the same canonical schema. It is not yet an Accepted toolchain decision. Review the actual production contract inventory, generated representations, validator performance, version/update policy and lockfile approach before revising ADR-009.
