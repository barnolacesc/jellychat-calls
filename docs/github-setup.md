# GitHub Setup, CI Security, and Automation Governance

This guide documents the settings and account-side setup for [JellyChat Calls](https://github.com/barnolacesc/jellychat-calls).

## 1. Repository Visibility and Plan Availability Matrix

GitHub features vary by repository visibility (public vs. private/internal) and billing plan. Keep these distinctions in mind regardless of whether your fork is private or public:

| Feature | Public repositories | Private / internal repositories | Official reference |
| --- | --- | --- | --- |
| **Repository Rulesets** | Available on all plans, including GitHub Free | Requires GitHub Pro, Team, or Enterprise Cloud | [Managing rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets) |
| **Push Rulesets** (path/size/extension rules) | Available where supported | Requires GitHub Team or Enterprise Cloud | [About rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets) |
| **Code Scanning (CodeQL)** | Free via Default Setup or Actions workflow | Requires GitHub Code Security / GitHub Advanced Security (GHAS) | [About code scanning](https://docs.github.com/en/code-security/code-scanning) |
| **Secret Scanning & Push Protection** | Free and enabled by default | Requires GitHub Secret Protection / GHAS | [About secret scanning](https://docs.github.com/en/code-security/secret-scanning) |
| **Gitleaks in CI (`.github/workflows/build.yaml`) & local pre-commit** | Runs on all plans | Runs on all plans (uses your GitHub Actions minutes) | [Gitleaks](https://github.com/gitleaks/gitleaks) |
| **Artifact Attestations (`actions/attest-build-provenance`)** | Available on all plans (writes to Sigstore public transparency log) | Requires **GitHub Enterprise Cloud** (not available on private Free/Pro/Team or GHES) | [Using artifact attestations](https://docs.github.com/en/actions/security-for-github-actions/using-artifact-attestations/using-artifact-attestations-to-establish-provenance-for-builds) |

## 2. Manual Branch Rules and Tag Rulesets

Configure rules manually in **Settings → Rules → Rulesets** (or **Branch protection rules** if your private plan does not include Rulesets). See [Managing rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets).

### `main` Branch Ruleset

- **Target branch:** `refs/heads/main` (Default branch).
- **Restrict deletions & block force pushes:** Enabled.
- **Require a pull request before merging:**
  - Require at least **1 approval** from a human reviewer with write access (automated reviewers such as CodeRabbit are advisory only).
  - Dismiss stale pull request approvals when new commits are pushed.
  - Require conversation resolution before merging.
- **Require status checks to pass before merging:**
  - Require branches to be up to date before merging.
  - Add the exact check names emitted by `.github/workflows/build.yaml`:
    - `Secrets (Gitleaks full checkout & all refs)`
    - `OpenSpec validation`
    - `Frontend (lint, format, tsc, unit tests, build)`
    - `.NET (format, analyzers, Release build, tests)`
    - `Package audits (npm & NuGet)`
    - `SBOM (SPDX & CycloneDX), license gate, Trivy scan`
    - `Infra/Dev disposable smoke & security`
    - `Infra/Dev Playwright (disabled)`
    - `Infra/Dev Playwright (enabled)`
  - Require `call / Analyze (csharp)` from `.github/workflows/codeql.yaml`.
  - *Note:* `Infra/Dev WebKit media compatibility (non-blocking)` runs with `continue-on-error: true` as a Linux synthetic-lab diagnostic and should **not** be added as a required status check.
  - *Note:* `.github/workflows/build.yaml` deliberately avoids `paths-ignore` so docs-only pull requests still report all required status checks instead of hanging in `Expected`.

### Release tag rulesets (`calls-v*`)

- **Target tags:** `refs/tags/calls-v*` (as referenced by [Release](release.md)).
- A repository administrator creates a release tag on the exact reviewed build commit. A separate rule blocks updates and deletions for all release tags. Enable **Immutable releases** and verify it before publishing.

## 3. GitHub Actions Security Model (Trusted vs. Untrusted PRs)

Follow [Security for GitHub Actions](https://docs.github.com/en/actions/security-for-github-actions):

- **Default zero token permissions:** `.github/workflows/build.yaml` and `.github/workflows/codeql.yaml` set `permissions: {}` at workflow level. Each CI job explicitly requests only `contents: read` (and `codeql.yaml` adds `actions: read` and `security-events: write` only on its CodeQL job).
- **No secrets on untrusted PRs:** CI runs on `pull_request` (merge-commit context) without secrets and sets `persist-credentials: false` on every `actions/checkout` step.
- **Forbidden dangerous triggers:** Do **not** introduce `pull_request_target` or privileged `workflow_run` workflows that check out, execute, or evaluate untrusted pull request code or artifacts.
- **Fork PR approvals:** Under **Settings → Actions → General → Fork pull request workflows from outside collaborators**, choose **Require approval for all outside collaborators**.
- **Immutable Action SHA pinning:**
  - First-party Actions in `.github/workflows/build.yaml` are pinned to full 40-character commit SHAs (`actions/checkout`, `actions/setup-node`, `actions/setup-dotnet`).
  - Containerized Gitleaks uses the pinned `ghcr.io/gitleaks/gitleaks` `v8.30.1` image index. Trivy CLI `v0.76.2` is verified against the official SHA-256 checksum of `trivy_0.76.2_checksums.txt` before extracting.
  - Under **Settings → Actions → General**, restrict allowed actions and enable SHA-pinning enforcement where supported by your repository/organization plan.
- **No overlap with `release.yaml`:** `.github/workflows/release.yaml` is owned by packaging and uses Release Please for version PRs, builds ZIP and source artifacts, and publishes immutable releases and catalog proposals. Non-publishing CI never creates releases, pushes commits, or modifies `manifest.json` / `build.yaml` / `Directory.Build.props`.
- **Release environments:** `calls-release-please`, `calls-build`, and `calls-release` accept only `main` and require environment approval. Administrator bypass is disabled.

### Immutable release token

1. Open the [fine-grained token form](https://github.com/settings/personal-access-tokens/new?name=JellyChat%20Calls%20immutability%20read&target_name=barnolacesc&administration=read). Choose a short expiration that covers the planned release.
2. For **Repository access**, choose **Only select repositories** and select `barnolacesc/jellychat-calls`. Under **Repository permissions**, confirm **Administration → Read-only** and GitHub's automatically included **Metadata → Read-only**. Generate the token.
3. Open [repository environments](https://github.com/barnolacesc/jellychat-calls/settings/environments), select **calls-release**, then select **Add environment secret**. Name it `CALLS_IMMUTABILITY_READ_TOKEN` and paste the value directly into GitHub. Keep the value out of commits, PRs, logs, and chat.

The workflow uses this token only to confirm that GitHub Immutable releases is enabled. Leave the publication opt-in off until a release is approved. See the [release guide](release.md).

## 4. CodeQL Compatibility

`.github/workflows/codeql.yaml` preserves the upstream `jellyfin/jellyfin-meta-plugins` CodeQL workflow (`scan-codeql.yaml` pinned by commit SHA) while replacing the hardcoded upstream repository identifier with `${{ github.repository }}` and enforcing top-level `permissions: {}`.

- If your repository is **private** without GitHub Code Security / GHAS, disable `.github/workflows/codeql.yaml` in **Actions** until licensed, or use GitHub's Default Setup once enabled.
- If a fork chooses to replace the `jellyfin/jellyfin-meta-plugins` reusable workflow with native `github/codeql-action` v4 steps, see [docs/workflows/codeql.yaml.template](workflows/codeql.yaml.template) and resolve the exact `v4` commit SHA from `github/codeql-action` before enabling:

```bash
git ls-remote --tags https://github.com/github/codeql-action.git 'refs/tags/v4*'
```

Never place unverified or mutable `@v4` tags into active `.github/workflows/*.yaml` files.

## 5. CodeRabbit Reviewer App Setup and Consent

CodeRabbit is configured in [`.coderabbit.yaml`](../.coderabbit.yaml) and runs as a GitHub App ([CodeRabbit Configuration Docs](https://docs.coderabbit.ai/getting-started/configure-coderabbit), [Configuration Reference](https://docs.coderabbit.ai/reference/configuration)).

### App Installation and Consent

1. Open the [CodeRabbit installation page](https://github.com/apps/coderabbitai/installations/new) and choose the `barnolacesc` account. For an existing installation, use **Configure** in [Installed GitHub Apps](https://github.com/settings/installations).
2. Choose **Only select repositories**, select `barnolacesc/jellychat-calls`, review the requested permissions, and select **Install** or **Save**. Complete any CodeRabbit onboarding for that repository.
3. Confirm that CodeRabbit reviews the next ready pull request against `main`. The repository config makes reviews advisory. A human reviewer still approves the PR. See [Manual Authorization Review](manual-authorization-review.md).

### Targeted Path Instructions

`.coderabbit.yaml` configures `reviews.tools.gitleaks` plus focused `path_instructions` for:

- **Signaling scope, revocation, and TURN brief leases** (`Api/**`, `Infrastructure/**`, `Configuration/**`, `web-src/**`)
- **Explicit retry bounds and media/observer cleanup** (`web-src/**`, `Infrastructure/**`)
- **Concurrency & race conditions** (`Infrastructure/**`, `Jellyfin.Plugin.JellyChat.Tests/**`)
- **Jellyfin 12.0.0 ABI bounds & release file protection** (`**/Jellyfin.Plugin.JellyChat.csproj`, `build.yaml`, `manifest.json`, `Directory.Build.props`)
- **CI supply-chain security & non-production isolation** (`.github/**`, `scripts/**`, `infra/dev/**`)
- **OpenSpec alignment** (`openspec/**`)

## 6. Renovate Configuration

1. Open the [Mend Renovate installation page](https://github.com/apps/renovate/installations/new) and choose the `barnolacesc` account. For an existing installation, use **Configure** in [Installed GitHub Apps](https://github.com/settings/installations).
2. Choose **Only select repositories**, select `barnolacesc/jellychat-calls`, review the requested permissions, and select **Install** or **Save**.
3. After the first run, confirm that Renovate reads the repository config and review its Dependency Dashboard or proposed dependency updates.

[`.github/renovate.json`](../.github/renovate.json) extends `config:recommended`, `mergeConfidence:all-badges`, `security:minimumReleaseAgeNpm`, and `helpers:pinGitHubActionDigests` ([Renovate Configuration Options](https://docs.renovatebot.com/configuration-options/)):

- **Minimum Jellyfin ABI preserved:** `Jellyfin.Controller`, `Jellyfin.Model`, and `/^Jellyfin\./` NuGet packages are disabled (`"enabled": false`) so Renovate never raises the minimum Jellyfin `12.0.0` target ABI automatically.
- **No risky automerge:** `"automerge": false` and `"platformAutomerge": false` are enforced globally, per-package, and for `vulnerabilityAlerts`.
- **Release age & major approval:** Standard updates wait `minimumReleaseAge: "7 days"`, and all `major` updates (including `.NET` SDK / `global.json`) require manual Dependency Dashboard approval.

## 7. Security Scans, Audits, SBOM, License Gate, and Trivy Policy

All CI logic lives in [`scripts/ci/`](../scripts/ci/) so every check can be run deterministically locally and in Actions:

- **Full-checkout all-refs Gitleaks (`scripts/ci/gitleaks.sh`):** Mandatory CI job with `fetch-depth: 0` running `gitleaks git --log-opts="--all" --redact=100`. [`.gitleaks.toml`](../.gitleaks.toml) avoids path-wide or revision-wide blanket exclusions and uses only narrow `[[allowlists]]` (`condition = "AND"`) matching both exact test path and exact synthetic test-fixture pattern. Optional local pre-commit is provided in [`.pre-commit-config.yaml`](../.pre-commit-config.yaml) (`pip install pre-commit && pre-commit install`), or developers can run `bash ./scripts/ci/gitleaks.sh --staged`.
- **Frontend lint, format, typecheck, test, build (`scripts/ci/frontend.sh`):**
  - Runs `npx tsc -b --pretty false` and `npx tsc --noEmit --pretty false` from `web-src/`.
  - Runs `scripts/ci/frontend-lint.mjs`, a deterministic TypeScript compiler-API AST + `.editorconfig` format gate using the already-installed `typescript` package (forbids `eval`, `new Function`, `document.write`, `dangerouslySetInnerHTML`, `innerHTML`/`outerHTML` assignment, `debugger`, `with`, CRLF, tabs, trailing whitespace, missing EOF newline, and conflict markers).
  - Runs Vitest (`npm test`), `node --test scripts/release-notes.test.mjs`, `npm run build`, and `git diff --exit-code` on committed `Jellyfin.Plugin.JellyChat/Web/` assets.
- **Package audits (`scripts/ci/audit.sh`):** Runs `npm --prefix web-src audit --audit-level=high` and `dotnet list Jellyfin.Plugin.JellyChat.sln package --vulnerable --include-transitive` (explicitly failing if any vulnerable NuGet package is listed). Because both npm and NuGet ecosystems are already audited here, OSV-Scanner is **not duplicated** in CI; [`scripts/ci/osv.sh`](../scripts/ci/osv.sh) remains available for optional local SBOM/lockfile cross-checks.
- **SPDX & CycloneDX SBOM + License Gate (`scripts/ci/sbom-license.sh`):** Generates both `artifacts/sbom/jellychat.cdx.json` (CycloneDX) and `artifacts/sbom/jellychat.spdx.json` (SPDX), then runs `trivy fs --scanners license --license-full --severity HIGH,CRITICAL --exit-code 1` to catch restricted/incompatible licenses against JellyChat's GPL-3.0 license.
- **Trivy report scans for pinned optional images (`scripts/ci/trivy.sh`):**
  - Scans the repository filesystem (`vuln,misconfig,license`).
  - When `TRIVY_PINNED_IMAGES` (repository variable) / `TRIVY_EXAMPLE_IMAGES` (env var) is set, verifies each image uses an immutable `@sha256:` digest and produces full JSON + table reports (`artifacts/trivy/image-*.json`) **without `--ignore-unfixed`**.
  - **Release policy for existing known base-image issues:** Known upstream OS/base-image CVEs (such as Debian/Jellyfin base-layer advisories) are **never silently ignored**. CI emits full reports on every run; release gates (`TRIVY_STRICT_IMAGE_GATE=1`) and packaging triage decide whether an upstream image digest bump or documented exception is required before cutting a release.
- **Provenance coordination:** Release artifact provenance/attestation belongs to packaging in `.github/workflows/release.yaml` (and depends on repository visibility/plan as noted in Section 1).

## 8. Disposable `infra/dev` Integration and Packaging Lock-Change Requests

### Disposable `infra/dev` Smoke/Security & Split Playwright

`.github/workflows/build.yaml` wires `infra-dev-smoke`, gating `playwright` (`disabled` and `enabled` matrix modes), and non-blocking `webkit-compat` directly through [`scripts/ci/infra-dev.sh`](../scripts/ci/infra-dev.sh) and [`infra/dev`](../infra/dev):

- **Strict isolation & cleanup:** Each run allocates a unique `COMPOSE_PROJECT_NAME` and an isolated `mktemp -d` state directory under `.local/`, enforces loopback-only bindings, rejects non-local `JELLYFIN_URL` values, warns on Kubernetes env vars, never logs synthetic credentials (`turn-secret`, `test-users.json`, `credentials.json`, TLS keys), and always tears down containers/volumes via `infra/dev destroy` + state cleanup on exit.
- **No configure-to-skip core CI:** `infra/dev` is mandatory for smoke, security, and gating Playwright runs.
- **Smoke & security (`smoke-security`):** Executes `infra/dev check`, `infra/dev start`, `infra/dev smoke`, `infra/dev security`, and optionally `infra/dev verify-abi` when `RUN_VERIFY_ABI=true` (repository variable) or `RUN_VERIFY_ABI=1` (local env).
- **Gating Playwright (`disabled` and `enabled`):**
  - `disabled`: runs `JELLYCHAT_CALLS_ENABLED=false` across gating `chromium,firefox` engines (`disabled` chat-only regression).
  - `enabled`: runs `JELLYCHAT_CALLS_ENABLED=true` across gating `chromium,firefox` engines with real media decoding across `direct`, `relay-udp`, and `relay-tls` (`media,renewal,reconnect,layouts,permission-denied`).
- **Linux WebKit diagnostic (`webkit-compat`):** Linux WebKit TURN TLS connectivity fails in the isolated synthetic lab (diagnostic limitation of Linux WebKit, not real Safari on macOS/iOS). Therefore `webkit-compat` runs separately and non-blockingly (`continue-on-error: true`, `direct` media smoke), or can be invoked standalone locally:

```bash
bash ./scripts/ci/infra-dev.sh webkit-compat
```

or directly via `infra/dev`:

```bash
JELLYCHAT_CALLS_ENABLED=true JELLYCHAT_BROWSER_ENGINE=webkit JELLYCHAT_BROWSER_MODE=direct JELLYCHAT_BROWSER_SCENARIO=media /bin/sh ./infra/dev calls-browser
```

### Packaging Lock-Change Requests (Not Modified Here)

Per repository ownership boundaries, dependency manifests and lockfiles (`web-src/package.json`, `web-src/package-lock.json`, `*.csproj`) are reserved by packaging. If the team wants dedicated external lint/E2E/NuGet lock tooling beyond the deterministic gates already active, packaging should review and commit the following lockfile changes:

1. **Frontend lint/format (optional upgrade over `scripts/ci/frontend-lint.mjs`):** Add `eslint`, `@eslint/js`, `typescript-eslint`, `eslint-plugin-react-hooks`, and `prettier` to `web-src/package.json` `devDependencies` with `"lint"` and `"format:check"` scripts, and regenerate `web-src/package-lock.json`. (`scripts/ci/frontend.sh` already invokes `npm run lint` and `npm run format:check` automatically if present.)
2. **Playwright test runner:** Keep `tests/browser/package.json` and `tests/browser/package-lock.json` managed via packaging alongside any `web-src` test tooling.
3. **NuGet lockfile (optional if OSV-Scanner NuGet scanning without SBOM is desired):** Enable `<RestorePackagesWithLockFile>true</RestorePackagesWithLockFile>` in `.csproj` / `Directory.Build.props` and commit `packages.lock.json`.
