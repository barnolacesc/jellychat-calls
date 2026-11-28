# Design: Public Plugin Distribution Readiness

## Architecture & Consolidation

### 1. Single-Repository Lab Topology
- `infra/compose.yaml` mounts the repository root read-only (`..:/source:ro`) into `web-build` and `dotnet-build` instead of referencing a separate sibling `../jellychat` checkout.
- `infra/build-plugin` creates an isolated working copy inside the container while excluding `.git`, `.local`, `.env`, `.env.local`, `.env.*.local`, `node_modules`, `bin`, `obj`, `out`, `artifacts`, `screenshots`, `dist`, TLS keys/certs, and lab credential files.
- `infra/dev` parameterizes both `COMPOSE_PROJECT_NAME` and `JELLYCHAT_LAB_STATE` (`LAB_STATE_DIR`) so multiple or throwaway verification runs never collide with default state, and `infra/prepare.py` validates that every published port binds `127.0.0.1` and every bind mount stays within the repo root or configured state directory.

### 2. Isolated Plugin Identity & Runtime ABI
- The built plugin assembly `Jellyfin.Plugin.JellyChatCalls.dll` is installed into its isolated plugin directory (`plugins/JellyChatCalls/`) inside the throwaway Jellyfin `/config/plugins` folder, clearing any stale plugin directory in the same lab instance.
- `infra/dev verify-abi` deploys the built plugin into an ephemeral `jellyfin/jellyfin:12.0` container (loopback-only) and runs `tests/smoke.py` (`seed`, `smoke`, `security`) against `JELLYCHAT_LAB_VERSION=12.0.0` to guard minimum `12.0.0.0` ABI compatibility.

### 3. Privacy, Licensing, and SBOM Readiness
- All canonical specs (`openspec/specs/jellychat-security/spec.md`), lab scripts, `.env.example`, and browser QA fixtures are reviewed to contain zero private host paths, personal identifiers, or real credentials.
- `.gitignore` excludes `.local/`, `.env`, `.env.*` (with `!.env.example`), browser `node_modules/`, `credentials.json`, screenshots, reports, keys, and certs.
- Private helper Node manifests (`tests/browser/package.json` and `tests/browser/package-lock.json`) carry `"version": "0.0.0"` so `npm sbom` can inspect all workspace Node dependency trees cleanly alongside `web-src/`.
- GPL-3.0 `LICENSE`, third-party notices, and modified-work attribution remain aligned with Corresponding Source reproducibility (`web-src/` -> embedded `Web/` assets).

### 4. Local HTTPS Native Catalog Gate
- Before any public manifest or GitHub release is permitted, a local HTTPS catalog harness (`tests/catalog/`, owned by packaging) serves the packaged plugin ZIP and manifest over loopback HTTPS using the lab CA.
- An isolated throwaway Jellyfin instance registers the local repository URL, installs `Jellyfin.Plugin.JellyChatCalls.dll` natively via Jellyfin's catalog API, verifies plugin load and `CallsEnabled=false` chat-only operation, upgrades to a higher test version preserving configuration, and rolls back cleanly.

### 5. Explicit Release Gates (Blocking Before Publish)
Public distribution remains blocked until every gate below has recorded passing evidence (or an explicit maintainer waiver where noted):

| Gate | Requirement | Current State |
| --- | --- | --- |
| G1: Privacy & Identity Metadata | Zero private paths/labels/secrets; isolated plugin name, GUID, DLL, manifest URLs, and docs | In progress (structure/packaging/docs) |
| G2: Source, Licenses & SBOM | GPL-3.0 notices/attribution verified; `npm sbom` and .NET/Web reproducible builds pass | Ready for CI verification |
| G3: CI & Lab Verification | `vitest`, `dotnet test`, `infra/dev check/start/smoke/security/turn-check/verify-abi/calls-browser` pass | Ready for Codex throwaway lab run |
| G4: Local HTTPS Catalog | Native Jellyfin catalog install, upgrade, and rollback pass locally | Owned by packaging (`tests/catalog/`) |
| G5: Physical Pilot | Two real Web users on distinct physical networks/NATs with real camera/mic + Coturn TLS | **Missing — blocking public publish** |
| G6: No-Publish Hold | No Git tag, public GitHub release, or upstream contact occurs during preparation | Enforced |
