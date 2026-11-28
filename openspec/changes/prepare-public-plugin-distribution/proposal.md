# Proposal: Prepare Public Plugin Distribution

## Why

Consolidate the JellyChat video calling plugin and its Docker/Playwright verification lab into a single self-contained repository prepared for eventual public plugin distribution, without publishing, tagging, contacting upstream, or exposing any private outer-repo paths, credentials, or personal metadata.

## Scope

1. **Single-repo lab consolidation**: Mount the repository root read-only (`..:/source:ro`) into build containers, exclude `.local/` and secret/generated artifacts from build archives, build and install the isolated plugin binary `Jellyfin.Plugin.JellyChatCalls.dll`, support isolated disposable Compose projects/state directories (`COMPOSE_PROJECT_NAME`, `JELLYCHAT_LAB_STATE`), keep all host listeners bound strictly to IPv4 loopback (`127.0.0.1`), and preserve older Jellyfin `12.0.0` runtime ABI checks (`verify-abi`) and full multi-engine browser QA coverage.
2. **Privacy, identity, and metadata review**: Audit and scrub any private absolute host paths, private labels, credentials, and inherited upstream identity/manifest fields; isolate plugin assembly/name/GUID (`JellyChatCalls` / `Jellyfin.Plugin.JellyChatCalls.dll`) from upstream `JellyChat` (`a69744cc-2281-48bf-adef-8e451a16ff71`); retain only synthetic fixtures (`lab-admin`, `lab-viewer-a`, `lab-viewer-b`, synthetic media and subtitles).
3. **Source, licensing, and SBOM hygiene**: Verify GPL-3.0 `LICENSE` compliance, upstream attribution and modified-version notices, reproducible frontend assets (`web-src` -> plugin `Web/`), and valid `version` fields (`0.0.0`) on private helper `package.json`/`package-lock.json` manifests so `npm sbom` succeeds.
4. **CI and native HTTPS catalog verification**: Validate local CI build/test workflows and native Jellyfin plugin repository install, upgrade, and rollback over a disposable local HTTPS catalog (`tests/catalog/`).
5. **Release gates (no-publish & missing physical pilot)**: Enforce an explicit no-publish hold until all automated gates pass and the missing two-network physical-device pilot is completed or explicitly waived by a maintainer.

## Evidence

- Canonical session security requirements preserved in `openspec/specs/jellychat-security/spec.md` (privacy-reviewed, no private paths or personal data).
- Existing plugin backend/frontend tests (`web-src` Vitest + Vite build, `.NET` Release tests in `Jellyfin.Plugin.JellyChat.sln`).
- Disposable Docker Compose lab checks (`infra/dev check`, `smoke`, `security`, `turn-check`, `verify-abi` against `jellyfin/jellyfin:12.0`, and `calls-browser` across `chromium`, `firefox`, and `webkit` for `media`, `renewal`, `reconnect`, `layouts`, `permission-denied`, `disabled`, `qa-overlay`, and `qa-capture`).
- Planned local HTTPS native catalog install/upgrade/rollback suite (`tests/catalog/`).
- Recorded gap: **Physical pilot missing** — all WebRTC/TURN/browser evidence to date comes from single-host loopback Docker/Playwright simulation; real two-network hardware testing has not yet been executed.

## Affected Trust Boundary

- **Build & archive boundary**: `infra/build-plugin` reads the repository root read-only and strips `.local/`, `.env*` (retaining `.env.example`), TLS keys, TURN secrets, and generated QA files before `npm ci` or `dotnet publish`.
- **Plugin identity & catalog boundary**: Separates `Jellyfin.Plugin.JellyChatCalls.dll` and its manifest/catalog metadata from upstream `JellyChat` so Jellyfin servers do not collide with or mis-upgrade upstream installations, and validates catalog downloads over TLS with verified checksums.
- **Lab network & CA boundary**: Host ports remain restricted to `127.0.0.1` in an explicit disposable Compose context; the synthetic lab CA is trusted only inside ephemeral test profiles/containers, never on host trust stores or production servers.

## Compatibility Effects

- Preserves Jellyfin `12.0.0.0` minimum `targetAbi` compatibility and verifies runtime loading on `jellyfin/jellyfin:12.0` (`verify-abi`) as well as `12.4`.
- Preserves `CallsEnabled = false` opt-in default so ordinary JellyChat SyncPlay chat works identically without Coturn or calling enabled.
- Isolates the distributed plugin binary/identity (`Jellyfin.Plugin.JellyChatCalls.dll`) from upstream `JellyChat` (`Jellyfin.Plugin.JellyChat.dll`).

## Non-Goals

- **No public publish**: No GitHub Release creation, tag pushing, `manifest.json` public release publishing, or upstream PR submission in this change.
- **No production deployment**: No public TURN deployment, external DNS/ACME provisioning, or testing against non-throwaway Jellyfin servers.
- **No protocol expansion**: No multi-party (>2 participant) mesh calling or replacement of SyncPlay playback control.
