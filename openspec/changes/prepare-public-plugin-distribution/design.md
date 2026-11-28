# Design: Public Plugin Distribution Readiness

## Architecture & Consolidation

### 1. Single-Repository Lab Topology
- `infra/compose.yaml` mounts the repository root read-only (`..:/source:ro`) into `web-build` and `dotnet-build` instead of referencing a separate outer checkout.
- `infra/build-plugin` creates an isolated working copy inside the container while excluding `.git`, `.local`, `.env`, `.env.local`, `.env.*.local`, `node_modules`, `bin`, `obj`, `out`, `artifacts`, `screenshots`, `dist`, TLS keys/certs, and lab credential files.
- `infra/dev` parameterizes both `COMPOSE_PROJECT_NAME` (default `jellychat-calls-dev`, refusing legacy `jellychat-video-dev`) and `JELLYCHAT_LAB_STATE` (confined within `<repo>/.local/`) so throwaway verification runs stay isolated, and `infra/prepare.py` validates that every published port binds `127.0.0.1` and every bind mount stays within the repo root or configured state directory.

### 2. Isolated Plugin Identity & Runtime ABI
- The built plugin assembly `Jellyfin.Plugin.JellyChatCalls.dll` uses a distinct plugin GUID and isolated plugin directory (`plugins/JellyChatCalls/`) inside disposable Jellyfin `/config/plugins` folders, clearing any stale plugin directory in the same lab instance.
- Stock Jellyfin `12.0` compatibility is verified via `infra/dev verify-abi` (`jellyfin/jellyfin:12.0`, loopback-only) running `tests/smoke.py` (`seed`, `smoke`, `security`) against `JELLYCHAT_LAB_VERSION=12.0.0`.

### 3. Privacy, Licensing, and SBOM Readiness
- All canonical specs (`openspec/specs/jellychat-security/spec.md`), lab scripts, `.env.example`, and browser QA fixtures are reviewed to contain zero private host paths, personal identifiers, or real credentials.
- `.gitignore` excludes `.local/`, `infra/openspec-cli/node_modules/`, `.env`, `.env.*` (with `!.env.example`), browser `node_modules/`, `credentials.json`, screenshots, reports, keys, and certs.
- Private helper Node manifests (`tests/browser/package.json` and `tests/browser/package-lock.json`) carry `"version": "0.0.0"` so `npm sbom` can inspect all workspace Node dependency trees cleanly alongside `web-src/`.
- GPL-3.0 `LICENSE`, third-party notices, and modified-work attribution remain aligned with Corresponding Source reproducibility (`web-src/` -> embedded `Web/` assets).

### 4. Local HTTPS Native Catalog Gate (`packaging/scripts/jellyfin-disposable-harness.mjs`)
- A local HTTPS catalog harness (`packaging/scripts/jellyfin-disposable-harness.mjs`) serves packaged plugin ZIPs and manifest JSON over loopback HTTPS using the isolated lab CA.
- Verified lifecycle against independent stock Jellyfin `12.4` disposable instance (runtime build `803e47a`): native repository add, preview install (`0.1.0.4001`), preview upgrade (`0.1.0.4002`), stable upgrade (`0.1.0.10000`), rollback to preview (`0.1.0.4002`), and uninstall.

### 5. Explicit Release Gates & Verified Distinctions

| Gate | Requirement | Observed Status |
| --- | --- | --- |
| G1: Privacy & Identity Metadata | Zero private paths/labels/secrets; isolated `Jellyfin.Plugin.JellyChatCalls.dll` + distinct GUID; Gitleaks across all refs & candidate working tree | Distinct GUID/assembly verified; Candidate development metadata normalized to the approved GitHub noreply address, original upstream objects preserved |
| G2: Source, Licenses & SBOM | GPL-3.0 notices/attribution verified; `npm sbom` and .NET/Web reproducible builds pass | Helper SBOM versions added; full SBOM/license sign-off open |
| G3: CI, ABI & Browser QA | Workflow runs; `12.0` ABI smoke/security; `12.4` Chromium/Firefox/WebKit (`direct`, `relay-udp`, `relay-tls`, `disabled`) | `12.0` ABI passed; `12.4` Chromium (`direct`/`relay-udp`/`relay-tls`/`disabled`) & Firefox (`direct`/`relay-udp`/`relay-tls`) native-decoded; Linux WebKit synthetic decoded `direct`/`relay-udp` (**`relay-tls` did not connect**); workflows **static syntax only** (no hosted Actions run); Jellyfin base image scan has **1 critical unfixed base-image finding** |
| G4: Local HTTPS Catalog | Native Jellyfin `12.4` catalog install, upgrade, rollback, uninstall via `packaging/scripts/jellyfin-disposable-harness.mjs` | **Passed** (`803e47a`: `0.1.0.4001` -> `0.1.0.4002` -> `0.1.0.10000` -> rollback `0.1.0.4002` -> uninstall) |
| G5: Physical Pilot & Safari | Two real users on separate networks (two-home pilot) + real Safari verification | **Open — blocking public release** |
| G6: Mandatory Release Authorizations & No-Publish Hold | Explicit maintainer release authorizations; no public release, tag push, or upstream contact | **Open / Hold active** |

### Release safeguards

Release Please prepares the paired version and changelog PR. A protected manual dispatch derives runtime version metadata from the merged SemVer, verifies build digests, and publishes into a new immutable GitHub release. It verifies that the peeled tag matches the build commit and checks uploaded digests before publication. Published assets cannot be replaced through the release workflow.
