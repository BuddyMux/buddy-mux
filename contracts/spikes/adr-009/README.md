# ADR-009 contract-source spike

Status: **Evaluation prototype — not an accepted production toolchain decision.**

## Question

Can one independently maintained contract source generate usable Rust and TypeScript types, while preserving the semantics needed by BuddyMux IPC and events?

## Candidate under test

- Canonical source: JSON Schema Draft-07.
- Rust type generation: Typify 0.11.0.
- TypeScript declarations: json-schema-to-typescript 16.0.0.
- TypeScript runtime schema validation: Ajv 8.20.0.
- Rust validation in this spike: Serde deserialization against Typify-generated types. This intentionally tests shape conversion; it does not prove that every JSON Schema assertion is enforced by Rust types.

JSON Schema is attractive because it is language-neutral and can be validated independently. Ajv documents Draft-07 as its default and supports the later 2019-09 and 2020-12 dialects too. See https://ajv.js.org/json-schema.

Typify can generate Rust definitions from JSON Schema using a macro, build script or builder API. Its own documentation cautions that the full JSON Schema constraint language cannot map perfectly to constructive Rust types; in particular, anyOf, numeric bounds and some additionalProperties forms need scrutiny. See https://docs.rs/typify/latest/typify/ and https://docs.rs/crate/typify/latest.

json-schema-to-typescript provides a CLI (json2ts) and compiles JSON Schema to TypeScript declarations. Version 16.0.0 requires Node.js 22.19 or newer according to its current README. See https://github.com/bcherny/json-schema-to-typescript.

## Coverage in this fixture

The schema includes:
- required fields and optional properties;
- a nullable object field and nullable string field;
- a string enum;
- a oneOf event payload with literal kind discriminators;
- nested $ref definitions;
- typed extension maps and JSON-valued dynamic maps;
- additionalProperties: false;
- scalar constraints (minLength, minimum, format).

Tests exercise two event variants, accepted and rejected enum/discriminator values, unknown envelope properties, numeric lower bounds, generated TypeScript assignments and generated Rust Serde round trips.

## Important limits and unresolved questions

1. **JSON Schema is a validation language, not a perfect type-generation language.** Passing this fixture does not prove arbitrary schemas can be mapped. Adopt a deliberately small supported schema subset and reject unsupported constructs in CI.
2. **Rust type generation is not equivalent to runtime JSON Schema validation.** A generated u64 or String may not enforce every schema keyword. Application validation must explicitly enforce constraints not represented by Rust types, or add a Rust JSON Schema validator after separate evaluation.
3. **Optional versus nullable semantics require special attention.** Rust Option<T> alone cannot distinguish an omitted field from explicit JSON null. The spike currently compiles and tests representative nullable fields, but a command/query contract inventory must identify where the distinction is behaviorally significant. Patch DTOs may need an explicit tri-state representation or an explicit wrapper.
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

No production toolchain is selected by this document. A passing test is one input to the ADR-009 decision; it is not sufficient by itself. Review the generated TypeScript and Rust representations and resolve all semantic gaps before using this approach for production contracts.
