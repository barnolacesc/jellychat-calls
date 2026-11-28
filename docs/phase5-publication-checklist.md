# Phase 5 Publication Checklist

Use this pre-publication checklist before preparing or publishing **JellyChat Calls** (plugin GUID `8cad27a9-36a6-4fa4-82a9-95a77ecf9ee8`, assembly `Jellyfin.Plugin.JellyChatCalls`, target ABI `12.0.0.0`, release namespace `calls-v`) or opening any external catalog PR.

> [!IMPORTANT]
> **Do not run external release, catalog, or public publish steps before candidate private approval.** The future repository is `barnolacesc/jellychat-calls`.

## 1. Candidate Private Approval

- [ ] Complete private review and maintainer sign-off on the release candidate (server plugin, web bundle, defaults, and security boundaries).
- [ ] Confirm `CallsEnabled` defaults to `false`, chat-only behavior is unchanged when off, and `TurnRelayOnly` fails closed when valid `TurnUrls` or `TurnSecretFile` are absent.
- [ ] Confirm runtime duplicate-injection suppression and documented uninstallation of original `itsmeares/jellychat` beforehand (coexistence unsupported; no automatic settings or password migration claimed; back up both configs).

## 2. Packaging Lifecycle, Build & Automated Checks

- [ ] Follow `packaging/README.md` and run the packaging lifecycle script on the final release candidate commit.
- [ ] Run frontend tests and production build, and verify committed assets match source (`Jellyfin.Plugin.JellyChat/Web/jellychat.js` and `jellychat.css`):
  - `cd web-src && npm ci && npm test && npm run build && cd ..`
- [ ] Run release-notes tests (`node --test scripts/release-notes.test.mjs`) and `.NET` Release tests (`dotnet test Jellyfin.Plugin.JellyChat.sln -c Release`).
- [ ] Check formatting and diff hygiene (`git diff --check`).
- [x] Exercise version synchronization and immutable-release safeguards locally, including wrong commit, altered assets, pre-existing release, and preview flags.

## 3. Security, Privacy & Hygiene Gates

- [ ] Run **Gitleaks** across the repository and confirm zero leaked secrets, tokens, or TURN static secrets.
- [ ] Complete the **manual privacy audit**: confirm no private paths, internal hostnames, private QA details, credentials, or unauthorized personal identifiers appear in tracked files, docs, or screenshots.
- [ ] Confirm screenshots come only from clean, synthetic, verified disposable runs (`assets/calls-lab.png` and chat theme previews with preserved CC BY 3.0 notices).
- [x] Confirm `LICENSE` (GPL-3.0), `CODE_OF_CONDUCT.md`, `.github/CONTRIBUTING.md`, `.github/SECURITY.md`, `docs/architecture.md`, `docs/release.md`, install/upgrade/rollback guides, compatibility scope, and generic `examples/coturn/` templates are accurate and consistent.

## 4. Lab & Real-World Pilot Validation

- [x] Local HTTPS lifecycle verified on **Jellyfin 12.4** (`0.1.0.4001 -> 0.1.0.4002 -> 0.1.0.10000 -> rollback 0.1.0.4002 -> uninstall`) using the `803e47a` release test fixture (note: fixture build, not final source tip).
- [x] **Jellyfin 12.0** lab verification passed for plugin injection, auth, SyncPlay, chat, and security suite (media matrix not run on `12.0`).
- [x] **Jellyfin 12.4** synthetic media matrix verified in lab: Chromium and Firefox decoded bidirectional audio/video over direct, TURN UDP, and TURN TLS; Linux WebKit decoded direct and TURN UDP (TURN TLS failed to connect).
- [ ] Re-verify local HTTPS lifecycle and lab checks on the final release candidate commit, and confirm whether Linux WebKit TURN TLS behavior is documented as a known limit or resolved.
- [ ] Complete a **private two-home (cross-NAT WAN) pilot** verifying direct ICE, STUN, Coturn TURN, and `TurnRelayOnly` fail-closed behavior across separate physical networks.
- [ ] Verify TURN TLS, media permissions, audio routing, and fullscreen behavior on physical macOS/iOS Safari using a trusted certificate. [Linux WebKit investigation](webkit-turn-tls.md).
- [x] Review each public advisory for the runtime, Caddy fixture, and optional relay. [Runtime image review](runtime-image-security.md).

## 5. Repository Setup & Opt-In Release Execution (Only After Approval)

- [ ] Manually enable GitHub Private Vulnerability Reporting and Immutable releases. Protect `main` and `calls-v*`, configure reviewer approvals and the protected immutability read token, and verify catalog and advisory links. [GitHub setup](github-setup.md).
- [ ] Confirm version mapping (`rc.1 => 0.1.0.4001`, `0.1.0 stable => 0.1.0.10000`), `calls-v` tag namespace, and standalone catalog targets (`catalog/preview/manifest.json` and `catalog/stable/manifest.json`).
- [ ] Only after candidate private approval, enable the required release opt-ins (`CALLS_RELEASE_ENABLED`, `CALLS_PUBLISH_ENABLED`, `CALLS_CATALOG_PR_ENABLED`) and approve the protected environment run.
