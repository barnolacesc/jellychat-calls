# Proposal: Prepare Public Plugin Distribution

## Why

Consolidate the JellyChat video calling plugin and its Docker/Playwright verification lab into a single self-contained repository prepared for eventual public plugin distribution, without publishing, tagging, contacting upstream, or exposing any private outer-repo paths, credentials, or personal metadata.

## Scope

1. **Single-repo lab consolidation**: Mount the repository root read-only (`..:/source:ro`) into build containers, exclude `.local/` and secret/generated artifacts from build archives, build and install the isolated plugin binary `Jellyfin.Plugin.JellyChatCalls.dll`, support isolated disposable Compose projects/state directories (`COMPOSE_PROJECT_NAME`, `JELLYCHAT_LAB_STATE`), keep all host listeners bound strictly to IPv4 loopback (`127.0.0.1`), and preserve older Jellyfin `12.0.0` runtime ABI checks (`verify-abi`) and full multi-engine browser QA coverage.
2. **Privacy, identity, and metadata review**: Audit and scrub any private absolute host paths, private labels, credentials, and inherited upstream identity/manifest fields; isolate plugin assembly/name/GUID (`JellyChatCalls` / `Jellyfin.Plugin.JellyChatCalls.dll`) from upstream `JellyChat` (`a69744cc-2281-48bf-adef-8e451a16ff71`); retain only synthetic fixtures (`lab-admin`, `lab-viewer-a`, `lab-viewer-b`, synthetic media and subtitles).
3. **Source, licensing, and SBOM hygiene**: Verify GPL-3.0 `LICENSE` compliance, upstream attribution and modified-version notices, reproducible frontend assets (`web-src` -> plugin `Web/`), and valid `version` fields (`0.0.0`) on private helper `package.json`/`package-lock.json` manifests so `npm sbom` succeeds.
4. **CI and native HTTPS catalog verification**: Validate workflow syntax statically and verify native Jellyfin plugin repository install, upgrade, rollback, and uninstall over a disposable local HTTPS catalog (`packaging/scripts/jellyfin-disposable-harness.mjs`).
5. **Release gates (no-publish, Safari, & missing physical pilot)**: Enforce an explicit no-publish hold until secret scanning, hosted CI, Safari verification, the real two-home physical pilot, and mandatory release authorizations are completed.

## Evidence

- Canonical session security requirements preserved in `openspec/specs/jellychat-security/spec.md` (privacy-reviewed, no private paths or personal data).
- Native HTTPS catalog lifecycle verified against independent stock Jellyfin `12.4` disposable lab via `packaging/scripts/jellyfin-disposable-harness.mjs` using runtime build `803e47a`: accepted package, installed preview `0.1.0.4001`, upgraded to preview `0.1.0.4002`, upgraded to stable `0.1.0.10000`, rolled back to preview `0.1.0.4002`, and uninstalled cleanly; distinct plugin GUID and `Jellyfin.Plugin.JellyChatCalls.dll` assembly verified. *(Evidence ref: `<catalog-harness-report>`)*
- Older runtime ABI verified against stock Jellyfin `12.0`: passed plugin injection, authentication, SyncPlay, chat, and security checks. *(Evidence ref: `<abi-12-smoke-report>`)*
- Browser QA matrix against Jellyfin `12.4`:
  - Chromium: native capture decoded direct, TURN UDP, and TURN TLS; disabled chat-only mode (`CallsEnabled=false`) verified. *(Evidence ref: `<browser-report-chromium>`)*
  - Firefox: native capture decoded direct, TURN UDP, and TURN TLS. *(Evidence ref: `<browser-report-firefox>`)*
  - Linux WebKit: synthetic capture fallback decoded direct and TURN UDP; TURN TLS did not connect. *(Evidence ref: `<browser-report-webkit>`)*
- Static CI / security posture: workflow syntax checked statically only (no hosted GitHub Actions run); Gitleaks across all refs and candidate working tree is in progress; runtime container image scan on the Jellyfin base image reported one critical unfixed base-image finding. *(Evidence refs: `<gitleaks-report>`, `<image-scan-report>`)*
- Open gaps: **real two-home physical pilot**, **real Safari verification**, **hosted GitHub Actions execution**, **completed repeat Gitleaks scan**, and **mandatory release authorizations**.

## Affected Trust Boundary

- **Build & archive boundary**: `infra/build-plugin` reads the repository root read-only and strips `.local/`, `.env*` (retaining `.env.example`), TLS keys, TURN secrets, and generated QA files before `npm ci` or `dotnet publish`.
- **Plugin identity & catalog boundary**: Separates `Jellyfin.Plugin.JellyChatCalls.dll` and its manifest/catalog metadata from upstream `JellyChat` so Jellyfin servers do not collide with or mis-upgrade upstream installations, and validates catalog downloads over TLS with verified checksums.
- **Lab network & CA boundary**: Host ports remain restricted to `127.0.0.1` in an explicit disposable Compose context; the synthetic lab CA is trusted only inside ephemeral test profiles/containers, never on host trust stores or production servers.

## Compatibility Effects

- Preserves Jellyfin `12.0.0.0` minimum `targetAbi` compatibility and verifies runtime loading on stock Jellyfin `12.0` as well as `12.4`.
- Preserves `CallsEnabled = false` opt-in default so ordinary JellyChat SyncPlay chat works identically without Coturn or calling enabled (verified in Chromium disabled-chat check).
- Isolates the distributed plugin binary/identity (`Jellyfin.Plugin.JellyChatCalls.dll`) and GUID from upstream `JellyChat` (`Jellyfin.Plugin.JellyChat.dll`).

## Non-Goals

- **No public publish**: No GitHub Release creation, tag pushing, `manifest.json` public release publishing, or upstream PR submission in this change.
- **No production deployment**: No public TURN deployment, external DNS/ACME provisioning, or testing against non-throwaway Jellyfin servers.
- **No protocol expansion**: No multi-party (>2 participant) mesh calling or replacement of SyncPlay playback control.
