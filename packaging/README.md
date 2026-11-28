# JellyChat Calls Packaging, Versioning & Catalog

Deterministic, offline-testable packaging and dual-channel Jellyfin 12 plugin catalog tooling for **JellyChat Calls** (`jellychat-calls`).

## Product Identity

- **Product Name:** `JellyChat Calls` (`jellychat-calls`)
- **Plugin GUID:** `8cad27a9-36a6-4fa4-82a9-95a77ecf9ee8`
- **Project / Solution:** `Jellyfin.Plugin.JellyChat/Jellyfin.Plugin.JellyChat.csproj` & `Jellyfin.Plugin.JellyChat.sln`
- **Compiled Assembly:** `Jellyfin.Plugin.JellyChatCalls.dll`
- **Target ABI / Framework:** `12.0.0.0` / `net10.0`
- **Git Tag Format:** `calls-v<semver>` (namespaced, independent of upstream `v*` tags)
- **Legal & Notices Bundled:** Root `LICENSE`, `ATTRIBUTION.md`, `THIRD_PARTY_NOTICES.md`, `licenses/`, plus `SOURCE.json` and `meta.json`.

## Version Source & 4-Part Jellyfin Mapping

Canonical SemVer lives in `packaging/version.json` and `.release-please-manifest.json`, synchronized to `packaging/version.props`, `Directory.Build.props`, and `build.yaml` via:

```bash
node packaging/scripts/version.mjs sync --semver <semver>
node packaging/scripts/version.mjs verify
node packaging/scripts/version.mjs msbuild-args --semver <semver>
```

Each SemVer maps deterministically to a monotonic, distinct 4-part Jellyfin `System.Version` (`MAJOR.MINOR.PATCH.REVISION`):

| SemVer | Channel | Catalog File | 4-Part Version |
| --- | --- | --- | --- |
| `M.m.p-<1..999>` | `preview` | `catalog/preview/manifest.json` | `M.m.p.<n>` |
| `M.m.p-alpha.<n>` | `preview` | `catalog/preview/manifest.json` | `M.m.p.<1000+n>` |
| `M.m.p-beta.<n>` | `preview` | `catalog/preview/manifest.json` | `M.m.p.<2000+n>` |
| `M.m.p-preview.<n>` / `pre.<n>` | `preview` | `catalog/preview/manifest.json` | `M.m.p.<3000+n>` |
| `M.m.p-rc.<n>` | `preview` | `catalog/preview/manifest.json` | `M.m.p.<4000+n>` |
| `M.m.p` (stable) | `stable` | `catalog/stable/manifest.json` | `M.m.p.10000` |

## Reproducible Packaging & Catalog Commands

```bash
# 1. Verify prebuilt frontend assets & sync version props
cd web-src && npm ci && npm test && npm run build && cd ..
git diff --exit-code -- Jellyfin.Plugin.JellyChat/Web/
node packaging/scripts/version.mjs sync --semver 0.1.0-preview.1
node packaging/scripts/version.mjs verify

# 2. Test solution & publish Jellyfin.Plugin.JellyChatCalls.dll with explicit 4-part version props
dotnet test Jellyfin.Plugin.JellyChat.sln -c Release \
  -p:Version=0.1.0.3001 -p:AssemblyVersion=0.1.0.3001 -p:FileVersion=0.1.0.3001
dotnet publish Jellyfin.Plugin.JellyChat/Jellyfin.Plugin.JellyChat.csproj -c Release \
  -p:Version=0.1.0.3001 -p:AssemblyVersion=0.1.0.3001 -p:FileVersion=0.1.0.3001 \
  -o out/calls-publish

# 3. Build deterministic ZIP + MD5 + SHA-256 sidecar + immutable source map
SOURCE_DATE_EPOCH=1764331200 node packaging/scripts/package.mjs \
  --publish-dir out/calls-publish \
  --output-dir out/calls-dist \
  --semver 0.1.0-preview.1 \
  --timestamp 2026-11-28T12:00:00Z \
  --source-commit <40-char-git-sha> \
  --require-pe-dll \
  --notes "Initial preview build."

# 4. Validate & add entry to channel catalog (only from verified packaged artifact)
node packaging/scripts/catalog.mjs add \
  --catalog catalog/preview/manifest.json \
  --channel preview \
  --zip out/calls-dist/Jellyfin.Plugin.JellyChatCalls_0.1.0-preview.1.zip \
  --sha256 out/calls-dist/Jellyfin.Plugin.JellyChatCalls_0.1.0-preview.1.zip.sha256 \
  --source-url https://github.com/<owner>/<repo>/releases/download/calls-v0.1.0-preview.1/Jellyfin.Plugin.JellyChatCalls_0.1.0-preview.1.zip \
  --semver 0.1.0-preview.1 \
  --notes "Initial preview build."
```

## Offline & Disposable Lifecycle Tests

```bash
node --test packaging/tests/*.test.mjs
```

To drive a throwaway local `jellyfin/jellyfin:12.4` instance (never production) via `POST /Repositories`, `POST /Packages/Installed/{name}?assemblyGuid&version&repositoryUrl`, `GET /Plugins`, `DELETE /Plugins/{guid}/{version}`, and `POST /System/Restart`, set `JELLYFIN_API_KEY` in the environment (never as a CLI argument) and run `packaging/scripts/jellyfin-disposable-harness.mjs` against a loopback `http://127.0.0.1:<port>` container URL.

## CI Workflow Guardrails

`.github/workflows/release.yaml` uses immutable 40-char pinned action SHAs, checks out `github.sha` with `persist-credentials: false`, separates draft Release Please (`draft: true`, `force-tag-creation: true`) and byte-tested build artifact upload (`actions/upload-artifact` v7) from attestation (`actions/attest` v4) and release/catalog publication (`actions/download-artifact` v8), and remains fail-closed behind `github.ref == 'refs/heads/main'`, `github.ref_protected == true` (branch protection / ruleset required on `main`), protected environments (`calls-release-please`, `calls-build`, `calls-release`), and opt-in repository variables (`CALLS_RELEASE_ENABLED`, `CALLS_PUBLISH_ENABLED`, `CALLS_CATALOG_PR_ENABLED`). Validate workflow syntax and shellcheck cleanliness author-time with `actionlint .github/workflows/release.yaml .github/workflows/calls-packaging-check.yml`.
