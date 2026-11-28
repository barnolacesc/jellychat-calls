# Phase 5 Publication Checklist

Use this pre-publication checklist before publishing **JellyChat Calls** (plugin GUID `8cad27a9-36a6-4fa4-82a9-95a77ecf9ee8`, assembly `Jellyfin.Plugin.JellyChatCalls`, target ABI `12.0.0.0`) or announcing a public plugin catalog.

## 1. Candidate Private Approval

- [ ] Complete private review and maintainer sign-off on the release candidate (server plugin, web bundle, configuration migration/defaults, and security boundaries).
- [ ] Confirm `CallsEnabled` defaults to `false`, chat-only behavior is unchanged when off, and `TurnRelayOnly` fails closed when valid `TurnUrls` or `TurnSecretFile` are absent.
- [ ] Confirm runtime duplicate-injection suppression and documented uninstallation of original `itsmeares/jellychat` beforehand (coexistence unsupported; no automatic settings or password migration claimed).

## 2. Build & Automated Verification

- [ ] Run frontend tests and production build, and verify committed assets match source (`Jellyfin.Plugin.JellyChat/Web/jellychat.js` and `jellychat.css`):
  - `cd web-src && npm ci && npm test && npm run build && cd ..`
- [ ] Run release-notes generator tests:
  - `node --test scripts/release-notes.test.mjs`
- [ ] Run `.NET` Release tests:
  - `dotnet test Jellyfin.Plugin.JellyChat.sln -c Release`
- [ ] Check formatting and diff hygiene (`git diff --check`).

## 3. Lab & Real-World Pilot Validation

- [ ] Confirm clean disposable lab pass on Jellyfin `12.4` (and `12.0` ABI compatibility) across Chromium, Firefox, and Linux WebKit.
- [ ] Run a **real two-home (cross-NAT WAN) pilot** verifying direct ICE, STUN, Coturn TURN, and `TurnRelayOnly` fail-closed behavior across separate physical networks.
- [ ] Verify physical macOS/iOS Safari media permissions, audio routing, and fullscreen behavior (or document remaining platform limits accurately).

## 4. Public Documentation & Hygiene

- [ ] Confirm no private filesystem paths, internal hostnames, credentials, real domains, QA findings, or identified third parties appear anywhere in tracked files or screenshots.
- [ ] Confirm screenshots come only from clean, synthetic, verified disposable runs (`assets/calls-lab.png` and chat theme previews with preserved CC BY 3.0 notices).
- [ ] Confirm `LICENSE` (GPL-3.0), `CODE_OF_CONDUCT.md`, `.github/CONTRIBUTING.md`, `.github/SECURITY.md`, install/upgrade/rollback guides, compatibility scope, and generic `examples/coturn/` templates are accurate and consistent.

## 5. Repository Setup & Release Execution

- [ ] Manually enable **GitHub Private Vulnerability Reporting** (Security Advisories) and replace placeholder links in `README.md`, `.github/SECURITY.md`, and `.github/ISSUE_TEMPLATE/config.yml` once the public repository URL is live.
- [ ] Configure repository branch/tag rulesets and review `.github/CODEOWNERS` before opening public contributions.
- [ ] Run `.github/workflows/release.yaml` to publish the signed-off release ZIP and update `manifest.json` (only claim a live Jellyfin plugin catalog once the release and manifest PR are merged).
