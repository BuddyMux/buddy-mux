# ADR-009 contract-source spike

Status: **Evaluation prototype — not an accepted production toolchain decision.**

## Question

Can one independently maintained contract source generate usable Rust and TypeScript types, while preserving the semantics needed for BuddyMux IPC and events?

## Candidate under test

- Canonical source: JSON Schema Draft-07.
- Rust type generation: Typify 0.11.0.
- Rust optional/null helpers: json-serde 1.1.1.
- TypeScript declarations: json-schema-to-typescript 16.0.0.
- TypeScript runtime schema validation: Ajv 8.20.0 plus ajv-formats 3.0.1.
- Rust validation in this spike: Serde deserialization against Typify-generated types. This tests structural decoding and selected round-trip semantics; it does not prove every JSON Schema assertion is enforced by Rust types.

JSON Schema is language-neutral and can be validated independently. Ajv's format checks are supplied separately by ajv-formats. See https://ajv.js.org/json-schema and https://ajv.js.org/packages/ajv-formats.html.

Typify generates Rust types from JSON Schema and uses Serde support for several constraints, including tested string length bounds. This spike tests its behavior rather than assuming every JSON Schema keyword is enforced. See https://docs.rs/typify/latest/typify/ and https://docs.rs/json-serde/latest/json_serde/.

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

The current GitHub Actions run verifies:
- TypeScript declarations generate successfully and pass strict type-checking.
- Ajv accepts both event variants and both subject branches, and rejects invalid discriminators, enums, unknown envelope properties, invalid date-time values and numeric bounds.
- Typify-generated Rust types compile and pass Serde round-trip tests for both event variants, the nullable object's object/null branches, and absent-versus-explicit-null semantics.
- Two inline nullable schema shapes (`type: [object, null]` and inline `oneOf`) collapsed explicit null in the Rust round trip. A named `$ref` to a `oneOf` definition with a distinct null branch passed the same test.
- Typify enforced the tested `minLength` constraint, but the generated Rust type accepted a value above the schema's numeric maximum. Runtime schema validation is therefore still required.

The TypeScript generation check runs the generator twice and compares outputs to detect nondeterminism.

## Important limits and unresolved questions

1. **JSON Schema is a validation language, not a perfect type-generation language.** Passing this fixture does not prove arbitrary schemas can be mapped. Adopt a deliberately small supported schema subset and reject unsupported constructs in CI.
2. **Generated DTOs are not a replacement for runtime validation.** Typify enforces some constraints through generated Serde code, but not all constraints map to Rust types. The canonical schema validator must remain authoritative for all schema assertions that affect acceptance.
3. **Optional-plus-nullable fields require a specific schema pattern.** For this candidate, use a named `$ref` to a `oneOf` definition with an explicit null branch. Inline multi-type and inline oneOf forms failed the absent-versus-null round-trip test. The pattern must be kept under regression tests.
4. **Open objects and unknown fields must be designed per DTO.** A Rust struct with ignored unknown fields is not equivalent to a TypeScript index signature. Do not rely on generated types alone to preserve unmodeled values across round trips.
5. **The spike pins direct tool versions but does not yet establish the production lockfile or workspace dependency policy.** Those belong to the selected implementation strategy after the experiment.

## Run locally

Node.js 22.19+:
    npm install --no-package-lock --ignore-scripts
    npm test

Rust stable:
    cargo test --manifest-path rust/Cargo.toml

The GitHub Actions workflow runs both checks on changes to this spike.

## Decision status

This experiment demonstrates that the candidate chain is technically viable for the tested subset, with explicit schema-shape rules and a separate runtime validator. It is not yet an Accepted toolchain decision. Review the actual production contract inventory, generated representations, version/update policy and lockfile approach before revising ADR-009.
