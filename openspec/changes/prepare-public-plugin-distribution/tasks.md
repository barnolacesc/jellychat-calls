# Tasks: Prepare Public Plugin Distribution

## 1. Self-Contained Lab & Repo Hygiene
- [x] Update `infra/compose.yaml` to mount repository root read-only (`..:/source:ro`), parameterize `LAB_STATE_DIR`, and keep all published host ports on `127.0.0.1`.
- [x] Update `infra/build-plugin` to exclude `.local/`, `.env*` (preserving `.env.example`), secrets, keys, and generated QA artifacts from build tarballs and build the plugin cleanly.
- [x] Update `infra/dev` and `infra/prepare.py` to verify loopback-only bindings, isolated mounts, explicit `COMPOSE_PROJECT_NAME` / `JELLYCHAT_LAB_STATE` support, `Jellyfin.Plugin.JellyChatCalls.dll` installation into an isolated plugin folder, and `12.0.0` `verify-abi` support.
- [x] Inspect and update `.env.example`, `.gitignore`, `tests/smoke.py`, `tests/stun.py`, and `tests/browser/` so no private host paths or personal identifiers exist, synthetic fixtures are preserved, and `tests/browser/package.json` + `package-lock.json` declare `"version": "0.0.0"` for `npm sbom`.
- [x] Review `openspec/specs/jellychat-security/spec.md` and `openspec/config.yaml` to confirm canonical specs are privacy-clean and preserved.

## 2. Privacy, Identity, Packaging & Docs Alignment (Cross-Worker)
- [ ] Verify isolated plugin identity (`Jellyfin.Plugin.JellyChatCalls.dll`, distinct Name, GUID, `build.yaml`, and non-colliding catalog/manifest metadata) with packaging worker.
- [ ] Verify GPL-3.0 license, modified-work notices, upstream attribution, and `README.md` / `AGENTS.md` accuracy with docs worker.
- [ ] Verify CI workflow runs `web-src` tests/build reproducibility, `npm sbom`, `.NET` Release tests, and static privacy/secret checks without publishing.

## 3. Regression Tests & Throwaway Lab Verification
- [ ] Run isolated disposable Compose verification: `infra/dev check`, `infra/dev test`, `infra/dev start`, `infra/dev smoke`, `infra/dev security`, `infra/dev turn-check`.
- [ ] Run `infra/dev verify-abi` against `jellyfin/jellyfin:12.0` (`12.0.0` runtime ABI) and confirm clean teardown.
- [ ] Run `JELLYCHAT_CALLS_ENABLED=true` `infra/dev calls-browser` across `chromium`, `firefox`, and `webkit` (`media`, `renewal`, `reconnect`, `layouts`, `permission-denied`, `qa-overlay`, `qa-capture`) plus `JELLYCHAT_CALLS_ENABLED=false` (`disabled` chat-only check).
- [ ] Run local HTTPS native catalog install, upgrade, and rollback verification (`tests/catalog/`).

## 4. Physical Pilot Gate & No-Publish Hold
- [ ] Confirm no public release, tag push, or upstream PR is triggered (`no-publish` gate enforced).
- [ ] Record missing two-network physical-device pilot (`physical-pilot: missing`) as an explicit release blocker in distribution evidence until two real browsers on separate networks complete an audio/video + Coturn TLS pilot.

## 5. Rollback Plan
- [ ] **Lab rollback**: Run `infra/dev destroy` and delete the disposable `JELLYCHAT_LAB_STATE` directory; no host Jellyfin server or trust store is modified.
- [ ] **Plugin/catalog rollback**: Uninstall `plugins/JellyChatCalls/` (or restore the previous signed-off ZIP + checksum entry in the local/staging catalog) and restart the throwaway Jellyfin instance; ordinary `JellyChat` (`a69744cc-2281-48bf-adef-8e451a16ff71`) remains untouched.
- [ ] **Repo rollback**: Revert the `prepare-public-plugin-distribution` consolidation commits on the isolated branch before any tag or release exists.
