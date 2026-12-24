# V3 Workspace Bootstrap

> Status: initial engineering workspace with the first pure Domain Kernel slice. This is not a claim that V3 product features are implemented.

## Toolchain pinned for the initial shell

| Layer | Version |
|---|---:|
| Rust minimum supported version (MSRV) | 1.92 |
| Rust toolchain used by CI | 1.100.1 |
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

Rust 1.100.1 is the toolchain pinned for reproducible CI builds. The workspace MSRV is 1.92 because the selected Tauri 2.13.1 / tauri-build 2.8.1 dependency chain declares Rust 1.92 as its minimum. Do not lower `rust-version` without rechecking all target-specific dependencies.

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

The Domain crate now contains only the initial pure kernel: opaque `EntityId`, checked one-based `Revision`, and an `Operation` lifecycle aggregate. It has no external dependencies. Application, Ports and Infrastructure remain boundary shells; no repositories, commands, persistence adapters, network clients or product workflows have been implemented. A Node-based architecture check verifies the declared internal crate dependency graph and guards Domain source against framework / infrastructure imports.

## Frontend shell

The Vue app is hosted by Tauri and built by Vite. The first view is deliberately a status shell. No IPC command is registered, and no client, filesystem, database or network permission is granted beyond Tauri's core defaults.

The UI is built and type-checked independently of product feature work.

## Deliberately deferred

- Production IPC schemas and generated DTOs: ADR-009 production contract inventory and C-01–C-10 resolutions remain open.
- SQLite, migrations, secret storage, HTTP/Gateway runtime, Provider Drivers and Client Adapters.
- Operation persistence, Application Operation Manager and event publication ports.
- UI routing, state management, component systems and product screens.
- Auto-updater, deep links, shell access and file-system plugins.
- Signing, notarization, distribution and release pipeline.

## Verification commands

```sh
pnpm install --frozen-lockfile
pnpm check:architecture
pnpm typecheck
pnpm build
cargo fmt --all -- --check
cargo test --workspace --locked
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo check --workspace --locked
```

The Foundation workflow runs the workspace checks on Ubuntu. The macOS app / DMG packaging smoke test is a separate manual validation gate.
