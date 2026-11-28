# Release Guide

**JellyChat Calls** uses an opt-in, gated release pipeline under the `calls-v` release namespace and standalone catalogs (`catalog/stable/manifest.json` and `catalog/preview/manifest.json`).

> [!IMPORTANT]
> **No public release or external catalog is published yet.** Do not execute external release, catalog PR, or publication steps before candidate private approval and manual repository/environment setup are complete.

For exact packaging, checksum, and local lifecycle command details, see `packaging/README.md`.

## Release Namespace & Four-Part Version Mapping

- **Tag namespace:** `calls-v` (for example `calls-v0.1.0-rc.1`, `calls-v0.1.0`).
- **Four-part plugin version mapping:**
  - Pre-release `rc.1` maps to `0.1.0.4001` (and subsequent RCs increment, e.g. `rc.2` -> `0.1.0.4002`).
  - Stable `0.1.0` maps to `0.1.0.10000`.
- **Standalone catalogs:**
  - Stable channel: `catalog/stable/manifest.json`
  - Preview / RC channel: `catalog/preview/manifest.json`

## Workflow Opt-Ins & Approval Gates

Public release automation stays disabled unless explicitly enabled by repository opt-ins and protected branch/environment approvals:

- `CALLS_RELEASE_ENABLED` — enables the release workflow execution path.
- `CALLS_PUBLISH_ENABLED` — enables publishing release artifacts.
- `CALLS_CATALOG_PR_ENABLED` — enables opening the automated catalog update pull request against `catalog/stable/manifest.json` or `catalog/preview/manifest.json`.
- **Protected `main` & environment approval:** Release publication requires protected `main` rulesets and manual environment approval before any artifact or catalog change goes public.

## Pre-Release Privacy & Security Gates

Before candidate approval or any public release:

1. Run **Gitleaks** across the repository/history to verify no secrets, tokens, or TURN shared secrets are present.
2. Complete a **manual privacy audit** ensuring no private paths, internal hosts, QA findings, credentials, or identifying details appear in tracked files, docs, or screenshots.
3. Run the packaging and automated test checks documented in `packaging/README.md` and `docs/development.md`.

## Verified Local HTTPS Lifecycle (Fixture Evidence)

A local HTTPS lifecycle pass was verified on **Jellyfin 12.4** using the `803e47a` build (**release test fixture, not the final source tip**):

```text
0.1.0.4001 -> 0.1.0.4002 -> 0.1.0.10000 -> rollback 0.1.0.4002 -> uninstall
```

### Current Verification Boundaries

- **Verified in lab:** Local HTTPS lifecycle on Jellyfin `12.4` (against the `803e47a` fixture), plus local lab checks on Chromium, Firefox, and Linux WebKit.
- **Not yet validated:**
  - Jellyfin `12.0` runtime execution (targeted via `12.0.0.0` ABI, not yet runtime-validated).
  - Real two-home (cross-NAT WAN) pilot.
  - Physical macOS/iOS Safari hardware/OS validation.
  - Final source-tip re-verification after all documentation and packaging updates land.
