# Desktop Application

The V3 desktop product is a Tauri application with a Vue/TypeScript presentation layer and a Rust Host. The Host owns application bootstrap and lifecycle; Application use cases and Domain rules remain outside the Tauri command handlers.

See [Project Structure](../../docs/engineering/PROJECT-STRUCTURE.md) and ADR-001.

## Frontend baseline

The desktop shell uses Vue 3 single-file components, TypeScript in strict mode, Vite and plain CSS. Tailwind CSS, a component library, routing and a global store are not part of the current baseline. Keep state local until multiple screens need to share it. Use existing theme values and scoped component styles for isolated UI; preserve keyboard access and visible focus. Keep Tauri calls in typed IPC adapters, validate responses at the boundary, and exercise both rejected requests and business errors in tests. Reassess a utility CSS framework or component kit against actual Phase 2 screens before adopting one.

## Developer IPC Console

Run `pnpm --dir apps/desktop tauri:dev` and open **Developer Tools**, or press `Cmd+Shift+D` on macOS / `Ctrl+Shift+D` on Windows and Linux. A plain browser can run the isolated TypeScript cases, but native cases remain blocked there. Run all can cancel the entered Operation: use only a disposable test ID. JSON reports exclude request/response payloads and raw errors.

To run repeatable native acceptance on macOS, use `BUDDYMUX_IPC_CONSOLE_SMOKE=1 pnpm --dir apps/desktop tauri:dev --no-watch` and look for its `NATIVE IPC CONSOLE` report and process exit status. The debug-only runner uses a fresh temporary SQLite store and exercises the actual WKWebView controls, transport and Rust commands. It does not register fixture IPC or use the normal app database. The synthetic keyboard event verifies the WebView binding, not operating-system shortcut delivery. Unsupported cases stay Blocked: invalid Rust output, integer parity on native requests without numeric fields, and deterministic revision-conflict details. Rust dispatcher tests and isolated TypeScript tests provide separate evidence.

PR #37 local acceptance (2026-12-26, macOS arm64): 9 native cases passed, including binary and malformed JSON-shaped payloads sent to both commands, queued Operation cancellation and read-back, and native AppError mapping. 3 isolated TypeScript cases passed; 3 native cases were blocked as described above. No failures. Windows and Linux native WebViews were not exercised.

Add diagnostic cases in `ui/src/devtools/ipc-console-cases.ts` using the shared runner and explicitly label their evidence layer. Keep native probes scoped to existing contracts and do not include sensitive payloads in exports. The developer entry is imported only for Vite dev; the production output test checks the emitted module graph.
