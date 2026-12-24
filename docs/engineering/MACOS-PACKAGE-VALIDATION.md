# macOS Package Validation

> Purpose: prove that the V3 Tauri desktop Host can produce a real macOS application bundle and DMG. This is an engineering smoke test, not a release pipeline.

## How to run

1. Merge the workspace lockfile PR so both `Cargo.lock` and `pnpm-lock.yaml` exist on `main`.
2. Open GitHub Actions → **V3 macOS Package Smoke Test**.
3. Choose **Run workflow** on `main`.
4. Download the `buddymux-macos-package-smoke-*` artifact after the run succeeds.

The workflow is manual-only. It does not run on every PR or source push because macOS packaging is slower than routine cross-platform compilation.

## What it checks

- Exact Node / pnpm / Rust versions used by the initial V3 workspace.
- Frozen pnpm dependency installation.
- Generation of the macOS icon set from the clearly labelled provisional engineering icon.
- Tauri build with the package-only override `tauri.package.conf.json`.
- Presence of a `.app` bundle and its executable.
- Validity of `Info.plist`.
- DMG integrity using `hdiutil verify`.

The normal `tauri.conf.json` remains unchanged with `bundle.active=false`. The package-only override enables only `app` and `dmg` targets for this workflow.

## Limitations

- The generated icon is an engineering placeholder, not approved brand artwork.
- The artifacts are unsigned and not notarized. They are for packaging / smoke-test inspection only and may be blocked by Gatekeeper when downloaded.
- The runner builds for its native macOS architecture. This is not yet a universal Intel + Apple Silicon release.
- No auto-update, signing, notarization, distribution or release workflow is established.
