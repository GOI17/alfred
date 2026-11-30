# Workspace and Homebrew preflight (#256)

Changes and release PRs targeting `main` use the same required Actions checks:
`Workspace preflight` and `Homebrew preflight`. Configure these as required
status checks from GitHub Actions with the branch up to date. Do not bypass these
checks for release PRs. If a Release Please workflow is waiting for approval,
approve the workflow for the reviewed candidate and wait for the results for its
current commit before merging. Never reuse the previous candidate's results.

- Workspace verifies the build, unit/CLI tests and package on macOS. The compiled
  app, Vite search fixtures (Linux), and chat lab have independent Playwright jobs.
  Download `workspace-browser-*-diagnostics` from a failed run for its HTML
  report and any retained Playwright traces/screenshots.
- Homebrew verifies the native and runtime matrix. The extracted candidate also
  starts Chromium on macOS ARM64 and Linux x64, logs in with a synthetic code,
  and verifies that the UI mounts and the session can load state. The publish
  workflow does the same before uploading assets or updating the tap. Neither
  test uses a real account or a provider.
- The aggregate checks require success, not just completion. A failing test
  blocks merge. At most one confirmed infrastructure failure per candidate may
  receive a targeted rerun (e.g. an unassigned runner); do not rerun functional
  failures to get a green check.
