# V3 Workspace Bootstrap

> Status: initial engineering shell only. This is not a claim that V3 product features are implemented.

## Toolchain pinned for the initial shell

| Layer | Version |
|---|---:|
| Rust toolchain | 1.100.1 (latest published stable on 2026-12-24) |
| Rust edition | 2024 |
| Tauri Rust runtime | 2.13.1 |
| Tauri CLI | 2.13.1 |
| Tauri JS API | 2.13.0 |
| Vue | 3.5.48 |
| Vite | 8.4.5 |
| TypeScript compiler | 6.0.2 via `@typescript/typescript6` npm alias |
| Vue language checker | vue-tsc 3.4.4 |
| Vite Vue plugin | 6.1.2 |
| Node.js minimum | 22.12.0 |
| pnpm | 10.28.1 |

Versions are exact pins, not floating ranges. TypeScript 7.1.2 was initially evaluated, but the first foundation CI run exposed that the current vue-tsc / Volar dependency chain declares a TypeScript peer range below 7. The project therefore uses the official TypeScript 6 compatibility package through the standard `typescript` dependency alias, rather than disabling strict peer checks or forcing an unsupported compiler into Vue tooling.

Rust 1.101.0 reaches its announced stable date on 2026-12-24, but the initial macOS runner could not download the target toolchain at the time this workflow ran. The pinned toolchain therefore stays on the latest already-published stable release, 1.100.1, until a later deliberate toolchain update.

The CI job generates and uploads the initial pnpm and Cargo lockfiles; those lockfiles must be committed from the successful CI artifact before the workspace is treated as reproducible.

## Rust dependency direction

```text
Domain
  ↑
Ports
  ↑
Application       Infrastructure
       \           /
           Runtime
              ↑
         Tauri Host
```

More explicitly:
- Domain has no internal or framework dependencies.
- Ports may depend on Domain.
- Application may depend on Domain and Ports.
- Infrastructure may depend on Domain and Ports.
- Runtime composes Application, Infrastructure and Ports.
- Tauri Host depends on Runtime and Tauri; Tauri APIs do not leak inward.

The current crates contain only crate-level documentation and the RuntimeAssembly marker. There are no entities, repositories, commands, persistence adapters, network clients or product workflows yet. A Node-based architecture check verifies the declared internal crate dependency graph and guards Domain source against framework / infrastructure imports.

## Frontend shell

The Vue app is hosted by Tauri and built by Vite. The first view is deliberately a status shell. No IPC command is registered, and no client, filesystem, database or network permission is granted beyond Tauri's core defaults.

The UI is built and type-checked independently of product feature work.

## Deliberately deferred

- Production IPC schemas and generated DTOs: ADR-009 production contract inventory and C-01–C-10 resolutions remain open.
- SQLite, migrations, secret storage, HTTP/Gateway runtime, Provider Drivers and Client Adapters.
- UI routing, state management, component systems and product screens.
- Auto-updater, deep links, shell access and file-system plugins.
- Signing, bundling and release pipeline.

## Verification commands

```sh
pnpm install --frozen-lockfile
pnpm check:architecture
pnpm typecheck
pnpm build
cargo fmt --all -- --check
cargo test --workspace --locked
cargo check --workspace --locked
```

The GitHub Actions foundation workflow runs these checks on macOS and publishes the generated lockfiles as an artifact until they are committed.
