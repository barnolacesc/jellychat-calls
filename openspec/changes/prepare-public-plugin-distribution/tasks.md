# Tasks: Prepare Public Plugin Distribution

## 1. Self-Contained Lab & Repo Hygiene
- [x] Update `infra/compose.yaml` to mount repository root read-only (`..:/source:ro`), use unique default project `jellychat-calls-dev`, parameterize `LAB_STATE_DIR`, and keep all published host ports on `127.0.0.1`.
- [x] Update `infra/build-plugin` to exclude `.local/`, `.env*` (preserving `.env.example`), secrets, keys, and generated QA artifacts from build tarballs and build the plugin cleanly.
- [x] Update `infra/dev` and `infra/prepare.py` to refuse legacy `jellychat-video-dev`, confine `JELLYCHAT_LAB_STATE` within `<repo>/.local/`, guard removals, verify loopback-only bindings, install `Jellyfin.Plugin.JellyChatCalls.dll` into an isolated plugin folder, and support `12.0.0` `verify-abi`.
- [x] Inspect and update `.env.example`, `.gitignore` (including `infra/openspec-cli/node_modules/`), `tests/smoke.py`, `tests/stun.py`, and `tests/browser/` so no private host paths or personal identifiers exist, synthetic fixtures are preserved, and `tests/browser/package.json` + `package-lock.json` declare `"version": "0.0.0"` for `npm sbom`.
- [x] Review `openspec/specs/jellychat-security/spec.md` and `openspec/config.yaml` to confirm canonical specs are privacy-clean and preserved.

## 2. Verified Disposable Lab, Catalog, ABI & Browser Matrix
- [x] Verify native Jellyfin `12.4` HTTPS catalog lifecycle via `packaging/scripts/jellyfin-disposable-harness.mjs` (runtime build `803e47a`): package accepted, preview `0.1.0.4001` installed, upgraded to preview `0.1.0.4002` and stable `0.1.0.10000`, rolled back to preview `0.1.0.4002`, uninstalled cleanly, and distinct plugin GUID/assembly verified. *(Evidence placeholder: `<attach-catalog-harness-803e47a-log>`)*
- [x] Verify stock Jellyfin `12.0` runtime ABI compatibility: plugin injection, authentication, SyncPlay, chat, and security checks passed. *(Evidence placeholder: `<attach-abi-12.0-smoke-log>`)*
- [x] Verify Jellyfin `12.4` Chromium (`direct`, `relay-udp`, `relay-tls` via native capture, plus `disabled` chat-only) and Firefox (`direct`, `relay-udp`, `relay-tls` via native capture). *(Evidence placeholder: `<attach-chromium-firefox-12.4-report>`)*
- [x] Record Linux WebKit `12.4` browser QA distinction: synthetic capture decoded `direct` and `relay-udp`, while `relay-tls` (`TURN TLS`) did not connect. *(Evidence placeholder: `<attach-webkit-12.4-report>`)*

## 3. Open Security, CI & Licensing Gates (Do Not Mark Done Until Completed)
- [ ] Complete repeat Gitleaks secret scan across all Git refs and candidate working tree (`in progress`). *(Evidence placeholder: `<attach-gitleaks-all-refs-report>`)*
- [ ] Triage and document the runtime image scan finding (one critical unfixed base-image finding in the Jellyfin base image; track upstream base image updates without embedding private paths). *(Evidence placeholder: `<attach-runtime-image-scan-summary>`)*
- [ ] Execute hosted GitHub Actions CI verification (only static workflow syntax has been checked; no hosted Actions run executed yet). *(Evidence placeholder: `<attach-hosted-ci-run-url>`)*
- [ ] Complete final GPL-3.0 license, modified-work notice, attribution, and full workspace `npm sbom` / `.NET` reproducibility sign-off. *(Evidence placeholder: `<attach-sbom-license-checklist>`)*

## 4. Open Physical Pilot, Safari & Release Authorization Gates
- [ ] Complete real Safari WebRTC + TURN TLS verification on macOS/iOS (distinguished from Linux WebKit synthetic-capture run where TURN TLS did not connect). *(Evidence placeholder: `<attach-safari-verification-report>`)*
- [ ] Complete user's real two-home physical-device pilot (`physical-pilot: open`) with real camera/microphone hardware over separate networks and Coturn TLS. *(Evidence placeholder: `<attach-two-home-pilot-report>`)*
- [ ] Obtain mandatory maintainer release authorizations before lifting the `no-publish` hold (no public release, tag push, or upstream PR may occur beforehand). *(Evidence placeholder: `<attach-release-authorization-record>`)*

## 5. Rollback Plan
- [ ] **Lab rollback**: Run `infra/dev destroy` and remove only the disposable subdirectory under `<repo>/.local/`; no host Jellyfin server or host trust store is modified.
- [ ] **Plugin/catalog rollback**: Use Jellyfin native catalog rollback (verified `0.1.0.10000` -> `0.1.0.4002`) or uninstall `plugins/JellyChatCalls/` via `packaging/scripts/jellyfin-disposable-harness.mjs` / Jellyfin plugin management; upstream `JellyChat` (`a69744cc-2281-48bf-adef-8e451a16ff71`) remains isolated.
- [ ] **Repo rollback**: Revert `prepare-public-plugin-distribution` commits prior to any public tag or release.
