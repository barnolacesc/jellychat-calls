# Tasks: Prepare Public Plugin Distribution

## 1. Self-Contained Lab & Repo Hygiene
- [x] Update `infra/compose.yaml` to mount repository root read-only (`..:/source:ro`), use unique default project `jellychat-calls-dev`, parameterize `LAB_STATE_DIR`, and keep all published host ports on `127.0.0.1`.
- [x] Update `infra/build-plugin` to exclude `.local/`, `.env*` (preserving `.env.example`), secrets, keys, and generated QA artifacts from build tarballs and build the plugin cleanly.
- [x] Update `infra/dev` and `infra/prepare.py` to refuse legacy `jellychat-video-dev`, confine `JELLYCHAT_LAB_STATE` within `<repo>/.local/`, guard removals, verify loopback-only bindings, install `Jellyfin.Plugin.JellyChatCalls.dll` into an isolated plugin folder, and support `12.0.0` `verify-abi`.
- [x] Inspect and update `.env.example`, `.gitignore` (including `infra/openspec-cli/node_modules/`), `tests/smoke.py`, `tests/stun.py`, and `tests/browser/` so no private host paths or personal identifiers exist, synthetic fixtures are preserved, and `tests/browser/package.json` + `package-lock.json` declare `"version": "0.0.0"` for `npm sbom`.
- [x] Review `openspec/specs/jellychat-security/spec.md` and `openspec/config.yaml` to confirm canonical specs are privacy-clean and preserved.

## 2. Verified Disposable Lab, Catalog, ABI & Browser Matrix
- [x] Verify native HTTPS on Jellyfin 12.4 with the final runtime source: preview install, upgrade to preview and stable, rollback, and clean uninstall. The synthetic preference was preserved.
- [x] Verify stock Jellyfin `12.0` runtime ABI compatibility: plugin injection, authentication, SyncPlay, chat, and security checks passed.
- [x] Verify Jellyfin `12.4` Chromium (`direct`, `relay-udp`, `relay-tls` via native capture, plus `disabled` chat-only) and Firefox (`direct`, `relay-udp`, `relay-tls` via native capture).
- [x] Record Linux WebKit `12.4` browser QA distinction: synthetic capture decoded `direct` and `relay-udp`, while the tested ICE stack rejected the private lab CA on TURN TLS. See [WebKit TURN TLS](../../../docs/webkit-turn-tls.md).

## 3. Security, CI and licensing
- [x] Repeat Gitleaks and manual privacy review on the candidate branch and release archives. Preserve the private backup and upstream authorship.
- [x] Assess each runtime image advisory and available fixes on the pinned amd64 and arm64 images. See [runtime image review](../../../docs/runtime-image-security.md).
- [ ] Execute hosted GitHub Actions CI verification (only static workflow syntax has been checked; no hosted Actions run executed yet). *(Evidence placeholder: `<attach-hosted-ci-run-url>`)*
- [x] Verify GPLv3, upstream and runtime notices, the release license inventory, and the published source archive layout.

- [x] Verify immutable publication checks and release version synchronization with local release tests.
- [x] Reject missing or malformed ZIP and source SHA-256 outputs and verify the workflow binding from the guarded build to verification and publication jobs in packaging regressions.
- [x] Verify both digest outputs against the downloaded artifacts in a [hosted build without publication](https://github.com/barnolacesc/jellychat-calls/actions/runs/46287263976).
- [x] Verify the portrait caption regression on Firefox and Chromium at 390×844.
- [x] Verify the candidate catalog lifecycle and preserved preferences. Validate matching DLL/ZIP bytes across clean builds, exact source provenance, and checksums.

## 4. Open physical pilot, Safari and release authorization
- [ ] Complete real Safari WebRTC + TURN TLS verification on macOS/iOS (distinguished from Linux WebKit synthetic-capture run where TURN TLS did not connect). *(Evidence placeholder: `<attach-safari-verification-report>`)*
- [ ] Complete user's real two-home physical-device pilot (`physical-pilot: open`) with real camera/microphone hardware over separate networks and Coturn TLS. *(Evidence placeholder: `<attach-two-home-pilot-report>`)*
- [ ] Obtain mandatory maintainer release authorizations before lifting the `no-publish` hold (no public release, tag push, or upstream PR may occur beforehand). *(Evidence placeholder: `<attach-release-authorization-record>`)*
- [x] Record maintainer authorization for the first experimental alpha before the two-home pilot. This authorization applies only after publication checks and hosted CI pass and does not approve a stable release or production deployment.

## 5. Rollback Plan
- [x] **Lab rollback**: Run `infra/dev destroy` and remove only the disposable subdirectory under `<repo>/.local/`; no host Jellyfin server or host trust store is modified.
- [x] **Plugin/catalog rollback**: Use Jellyfin native catalog rollback (verified `0.1.0.10000` -> `0.1.0.4002`) or uninstall `plugins/JellyChatCalls/` via `packaging/scripts/jellyfin-disposable-harness.mjs` / Jellyfin plugin management; upstream `JellyChat` (`a69744cc-2281-48bf-adef-8e451a16ff71`) remains isolated.
- [ ] **Repo rollback**: Revert `prepare-public-plugin-distribution` commits prior to any public tag or release.
