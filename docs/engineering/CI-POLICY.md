# V3 GitHub Actions Policy

> Scope: CI scheduling and cost control for the V3 engineering workspace.

## Goals

- Run checks when the changed files can affect the thing being checked.
- Avoid duplicate work for the same commit.
- Validate a pull request before merge and validate relevant changes again on `main`.
- Keep documentation-only reviews fast.

## Workflows

### V3 Foundation

Runs for pull requests targeting `main` and pushes to `main`, only when one or more of these paths change:

- Cargo workspace / Rust toolchain / Rust crates;
- Tauri host, Vue UI, package manifests and pnpm workspace configuration;
- architecture-boundary check;
- production IPC contract directories (`contracts/ipc/`, `contracts/schemas/`);
- the Foundation workflow itself.

It does **not** run for ordinary Markdown / README / blueprint-only changes.

Checks: dependency boundary, Vue type-check and Vite build, Rust formatting, workspace tests, Clippy and Cargo check.

Routine Foundation checks use `ubuntu-latest` and install the official Tauri Linux development dependencies (WebKitGTK 4.1, AppIndicator, OpenSSL, librsvg and build tools). This avoids reserving macOS runners for ordinary PR compilation. It verifies the workspace and Tauri Host compile for Linux. macOS-specific application packaging is a separate manual gate; a prior macOS Foundation run already compiled the initial Host successfully.

When a successful push-to-`main` Foundation run detects that either root lockfile is missing, a separate job with write permission downloads the exact artifacts produced by that successful run and opens a lockfile-only PR. The ordinary PR build job remains read-only. Once the lockfile PR is merged, the next Foundation run uses frozen pnpm installation and `cargo --locked`.

### ADR-009 Contract Tool Spike

Runs only for pull requests targeting `main` that change executable Spike inputs:
- the sample JSON Schema;
- package / test / type-check scripts;
- Rust manifest or Rust source;
- the workflow itself.

README-only edits under the Spike directory do not start the two-language test jobs.

### Manual runs

Both workflows retain `workflow_dispatch` for an intentional manual re-run. Use this for a diagnostic retry or when a change is outside the normal path list but needs explicit validation.

## Duplicate and stale run control

Both workflows use a concurrency group per PR (or per ref for pushes) with `cancel-in-progress: true`. When a PR receives a newer commit, a queued or running check for the older commit is no longer useful and is cancelled in favor of the newest revision.

Feature branches do not have a separate `push` trigger. Their commits are validated by the PR workflow; the `push` trigger is reserved for relevant changes landing on `main`. This avoids running the same full workflow twice for every branch commit.

## Documentation-only changes

For README, Markdown, blueprint and ordinary engineering-document edits:
- review the diff and links;
- run any specifically relevant lightweight documentation check when needed;
- do not wait for Rust / Tauri / Vue compilation.

GitHub path-filtered workflows are skipped entirely when no path matches. GitHub documents that a skipped workflow can leave a check pending if that workflow is configured as a required branch-protection check. Therefore, until we add a stable always-reporting gate for filtered workflows, do not mark these path-filtered workflows as required status checks. The current repository has no required-check branch rule enabled.

## Usage and storage

BuddyMux is a public repository and these workflows use standard GitHub-hosted runners. GitHub states that standard runners in public repositories are free; larger runners are billed separately. Workflow artifacts still use repository artifact storage, so generated lockfile artifacts use a short seven-day retention period.

Official references:
- [GitHub Actions billing and usage](https://docs.github.com/en/actions/concepts/billing-and-usage)
- [Workflow syntax: paths filters and concurrency](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)
- [Control workflow concurrency](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)
- [Tauri Linux prerequisites](https://v2.tauri.app/start/prerequisites/)

## Current limitations

- The generated lockfile PR is intentionally separate from the Foundation code PR. The files come from a successful mainline validation run; merging them triggers a second Foundation run in frozen-lockfile mode.
- The Foundation workflow validates the Tauri Host compilation; it does not yet build a signed installer. Packaging is a separate validation gate after the Host build is stable.
- If branch protection later makes checks mandatory, replace workflow-level path skipping with an always-reporting lightweight gate plus conditional build jobs; do not mark a skipped workflow as a required check.
