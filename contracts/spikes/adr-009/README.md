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
- Rust validation in this spike: Serde deserialization against Typify-generated types. This tests structural decoding and tri-state property semantics; it does not prove every JSON Schema assertion is enforced by Rust types.

JSON Schema is language-neutral and can be validated independently. Ajv documents Draft-07 as its default and supports later 2019-09 and 2020-12 dialects too. Ajv's format checks are supplied separately by ajv-formats. See https://ajv.js.org/json-schema and https://ajv.js.org/packages/ajv-formats.html.

Typify can generate Rust definitions from JSON Schema using a macro, build script or builder API. Its current documentation explains that optional non-null fields use json-serde helpers so that missing and explicit null can be distinguished; it also cautions that numeric bounds and some advanced schema constructs do not translate into Rust types. See https://docs.rs/typify/latest/typify/ and https://docs.rs/json-serde/latest/json_serde/.

json-schema-to-typescript provides a CLI (json2ts) and compiles JSON Schema to TypeScript declarations. Version 16.0.0 requires Node.js 22.19 or newer according to its current README. See https://github.com/bcherny/json-schema-to-typescript.

## Coverage in this fixture

The schema includes:
- required fields and optional properties;
- optional-plus-nullable properties;
- a string enum;
- a oneOf event payload with literal kind discriminators;
- nested $ref definitions;
- typed extension maps and JSON-valued dynamic maps;
- additionalProperties: false;
- scalar constraints (minLength, minimum, format).

Tests exercise two event variants, accepted and rejected enum/discriminator values, unknown envelope properties, numeric lower bounds, date-time format validation, generated TypeScript assignments, Rust Serde round trips, absent-versus-null preservation, and rejection of null for a non-nullable optional map.

## Important limits and unresolved questions

1. **JSON Schema is a validation language, not a perfect type-generation language.** Passing this fixture does not prove arbitrary schemas can be mapped. Adopt a deliberately small supported schema subset and reject unsupported constructs in CI.
2. **Rust type generation is not equivalent to runtime JSON Schema validation.** A generated String does not enforce minLength; numeric bounds also need explicit runtime validation unless represented by a narrower integer type. The application must not assume generated DTOs enforce every schema keyword.
3. **Optional versus nullable semantics are testable but dependency-sensitive.** Typify 0.11 emits json-serde attributes for the distinction and therefore generated Rust compilation needs json-serde. The test verifies that omitted and explicit-null values survive a round trip as distinct states.
4. **Open objects and unknown fields must be designed per DTO.** A Rust struct with ignored unknown fields is not equivalent to a TypeScript index signature. Do not rely on generated types alone to preserve unmodeled values across round trips.
5. **The spike pins direct tool versions but intentionally does not yet introduce production lockfiles or workspace-wide dependency policy.** Those belong to the selected implementation strategy after the experiment.

## Run locally

Node.js 22.19+:
    npm install --no-package-lock --ignore-scripts
    npm test

Rust stable:
    cargo test --manifest-path rust/Cargo.toml

The GitHub Actions workflow runs both checks on changes to this spike.

## Decision status

No production toolchain is selected by this document. A passing test is one input to the ADR-009 decision; it is not sufficient by itself. Review generated TypeScript and Rust representations and resolve all semantic gaps before using this approach for production contracts.
