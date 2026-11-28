# Third-Party Notices and Dependency License Inventory

This document records the licensing provenance, bundled runtime notices, distribution considerations for compiled plugin archives, and an auditable dependency-license inventory for **JellyChat**.

> **Scope & Accuracy Note:** This document summarizes observed repository history, package metadata, and local audit evidence. It is an engineering provenance record, not legal advice. Where upstream package metadata is incomplete or external lockfiles lie outside this isolated worktree, those gaps are flagged explicitly below.

---

## 1. Project License & Historical Ancestry

- **Current Repository License:** GNU General Public License v3.0 ([LICENSE](LICENSE)). The root `LICENSE` file is kept unchanged.
- **Documented Git Ancestry:**
  1. `c354552` — Initial commit derived from the GPL-3.0 Jellyfin plugin template (`jellyfin/jellyfin-plugin-template`).
  2. `1117f4c` — Upstream `AbhayVAshokan/jellyfin-syncplay-chat` commit that briefly added an MIT License notice (`Copyright (c) 2026 Abhay V Ashokan`).
  3. `c760538` — Reinstated the GNU General Public License v3.0 in root `LICENSE`.
- **Preserved Historical MIT Notice:** To retain applicable historical copyright and permission notices from commit `1117f4c` for any retained or derived portions, the verbatim MIT notice text is preserved in [licenses/MIT-AbhayVAshokan-2026.txt](licenses/MIT-AbhayVAshokan-2026.txt).

---

## 2. Compiled Plugin ZIP (`Jellyfin.Plugin.JellyChat_<version>.zip`) & Corresponding Source

The release workflow packages the `dotnet publish` output of `Jellyfin.Plugin.JellyChat/Jellyfin.Plugin.JellyChat.csproj` into `Jellyfin.Plugin.JellyChat_<version>.zip`. That archive contains non-source object code (`Jellyfin.Plugin.JellyChat.dll` plus `Web/jellychat.js` and `Web/jellychat.css`, which are also embedded as resources inside the assembly).

### Notices Packaged With the Compiled Plugin

`Jellyfin.Plugin.JellyChat/Jellyfin.Plugin.JellyChat.csproj` copies the following files into the publish output directory (and thus into the compiled plugin ZIP):

- `LICENSE` (GPL-3.0 full text)
- `THIRD_PARTY_NOTICES.md` (this notice and inventory file)
- `ATTRIBUTION.md` (upstream ancestry, Jellyfin branding/non-affiliation, and media attribution)
- `licenses/` (verbatim MIT license texts for historical `1117f4c` and bundled web runtime dependencies)

### Bundled Web Runtime Notices (`Web/jellychat.js`)

`Jellyfin.Plugin.JellyChat/Web/jellychat.js` is an IIFE bundle produced from `web-src/` via Vite (`web-src/vite.config.ts`). It bundles **only** the following runtime npm packages (including `react/jsx-runtime` via `web-src/tsconfig.json` `"jsx": "react-jsx"` and `react-dom/client`):

| Package | Version | Scope | License | Copyright Holder | Verbatim License File |
| --- | --- | --- | --- | --- | --- |
| `react` | `19.2.7` | Direct runtime (`react`, `react/jsx-runtime`) | `MIT` | Meta Platforms, Inc. and affiliates | [licenses/MIT-react-19.2.7.txt](licenses/MIT-react-19.2.7.txt) |
| `react-dom` | `19.2.7` | Direct runtime (`react-dom/client`) | `MIT` | Meta Platforms, Inc. and affiliates | [licenses/MIT-react-dom-19.2.7.txt](licenses/MIT-react-dom-19.2.7.txt) |
| `scheduler` | `0.27.0` | Transitive runtime (via `react-dom`) | `MIT` | Meta Platforms, Inc. and affiliates | [licenses/MIT-scheduler-0.27.0.txt](licenses/MIT-scheduler-0.27.0.txt) |

`web-src/vite.config.ts` prepends a `/*! ... */` notice header directly onto `Jellyfin.Plugin.JellyChat/Web/jellychat.js` after minification so the bundled runtime MIT copyright and permission notices remain intact inside both the standalone asset and the embedded assembly resource.

### Corresponding Source Under GPL-3.0 Section 6

When conveying the compiled plugin ZIP (for example via GitHub Releases), GPL-3.0 Section 6(d) requires offering machine-readable Corresponding Source on the same or an equivalently accessible network server at no further charge, with clear directions alongside the object code. For JellyChat, Corresponding Source comprises the complete source tree for the release tag (`Jellyfin.Plugin.JellyChat/`, `web-src/`, `Directory.Build.props`, `build.yaml`, `Jellyfin.Plugin.JellyChat.sln`, `web-src/package.json`, `web-src/package-lock.json`, `licenses/`, `LICENSE`, `ATTRIBUTION.md`, and `THIRD_PARTY_NOTICES.md`).

### Redistributing Documentation or Release Screenshots

Screenshots in `assets/` (`assets/screenshot-violet.png`, `assets/screenshot-glass.png`) reside in the source repository (they are not included in the compiled plugin ZIP). They depict Jellyfin Web together with frames from *"Big Buck Bunny"* (`(c) 2008 Blender Foundation`, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)). Any redistribution of those screenshots must preserve the CC BY 3.0 attribution and Jellyfin non-affiliation notices in [ATTRIBUTION.md](ATTRIBUTION.md) and [assets/ATTRIBUTION.md](assets/ATTRIBUTION.md).

---

## 3. Auditable Dependency-License Inventory

### 3.1 Frontend npm Inventory (`web-src/package.json` & `web-src/package-lock.json`)

- **Total resolved components:** **182** (`web-src/package-lock.json` lockfile v3; all 182 entries carry an explicit `license` field).
- **Runtime bundled scope (`dev` absent):** **3** components (`react@19.2.7`, `react-dom@19.2.7`, `scheduler@0.27.0`), all `MIT`.
  - Inspected `web-src/package.json` and `web-src/package-lock.json`: `clsx` is **not** a dependency of `web-src`.
- **Build & test scope (`"dev": true`, not bundled into `Web/jellychat.js`):** **179** components:
  - `MIT`: **161** components (including direct devDependencies `@types/react@19.3.3`, `@types/react-dom@19.3.0`, `@vitejs/plugin-react@4.7.0`, `jsdom@26.1.0`, `vite@7.3.8`, `vitest@4.1.12`)
  - `ISC`: **8** components (`@asamuzakjp/css-color/node_modules/lru-cache@10.4.3`, `electron-to-chromium@1.5.495`, `lru-cache@5.1.1`, `picocolors@1.1.1`, `saxes@6.0.0`, `semver@6.3.2`, `siginfo@2.0.0`, `yallist@3.1.1`)
  - `Apache-2.0`: **4** components (`baseline-browser-mapping@2.11.40`, `expect-type@1.4.0`, `typescript@5.9.3`, `xml-name-validator@5.0.0`)
  - `BSD-2-Clause`: **2** components (`entities@6.0.1`, `webidl-conversions@7.0.0`)
  - `BSD-3-Clause`: **2** components (`source-map-js@1.2.4`, `tough-cookie@5.1.2`)
  - `MIT-0`: **1** component (`@csstools/color-helpers@5.1.0`)
  - `CC-BY-4.0`: **1** component (`caniuse-lite@1.0.30001828`) — **build-only data** used by `browserslist` / `@babel/helper-compilation-targets`, not shipped in `Web/jellychat.js`.

---

### 3.2 .NET NuGet Inventory (`Jellyfin.Plugin.JellyChat.csproj` + `Jellyfin.Plugin.JellyChat.Tests.csproj`)

- **Total restored unique package variants:** **56** (recorded in `.local/inputs/license-inventory.json`).
- **Distribution note:**
  - `Jellyfin.Plugin.JellyChat.csproj` marks `Jellyfin.Controller` and `Jellyfin.Model` with `<ExcludeAssets>runtime</ExcludeAssets>` (compile-time host references supplied by the Jellyfin 12 server at runtime) and marks `SerilogAnalyzer`, `StyleCop.Analyzers`, and `SmartAnalyzers.MultithreadingAnalyzer` with `PrivateAssets="All"` (build-time Roslyn analyzers).
  - `Jellyfin.Plugin.JellyChat.Tests.csproj` (`IsTestProject=true`, `IsPackable=false`) brings in the xUnit/VSTest/EF transitive test graph strictly for `dotnet test`.
  - None of these 56 NuGet packages are bundled as third-party `.dll` dependencies inside the published plugin ZIP.

#### Summary Counts (56 Total Variants)

| Metadata Classification | Count | Breakdown |
| --- | --- | --- |
| SPDX `expression` | **49** | `29 MIT`, `10 Apache-2.0`, `2 BSD-3-Clause`, `8 GPL-3.0-only` |
| Embedded package license `file` | **4** | `Diacritics` (`LICENSE`, MIT), `ICU4N` (`LICENSE.txt`, Apache-2.0 + carried notices), `ICU4N.Transliterator` (`LICENSE.txt`, Apache-2.0 + carried notices), `J2N` (`LICENSE.txt`, Apache-2.0) |
| Legacy `licenseUrl` (`license: null` in `.nuspec`) | **3** | `Microsoft.Extensions.Caching.Memory` `2.0.0` (Apache-2.0 via `aspnet/Home`), `SmartAnalyzers.MultithreadingAnalyzer` `1.1.31` (MIT via upstream repo), `SerilogAnalyzer` `0.15.0.0` (legacy GitHub `licenseUrl`; see gap warning below) |

#### Complete 56-Package NuGet Table

| Package ID | Version | Scope | Metadata Type | License / Evidence |
| --- | --- | --- | --- | --- |
| `Jellyfin.Controller` | `12.0.0` | Compile host API (`ExcludeAssets=runtime`) + Tests | `expression` | `GPL-3.0-only` |
| `Jellyfin.Model` | `12.0.0` | Compile host API (`ExcludeAssets=runtime`) + Tests | `expression` | `GPL-3.0-only` |
| `Jellyfin.Common` | `12.0.0` | Transitive host/test | `expression` | `GPL-3.0-only` |
| `Jellyfin.Data` | `12.0.0` | Transitive host/test | `expression` | `GPL-3.0-only` |
| `Jellyfin.Database.Implementations` | `12.0.0` | Transitive host/test | `expression` | `GPL-3.0-only` |
| `Jellyfin.Extensions` | `12.0.0` | Transitive host/test | `expression` | `GPL-3.0-only` |
| `Jellyfin.MediaEncoding.Keyframes` | `12.0.0` | Transitive host/test | `expression` | `GPL-3.0-only` |
| `Jellyfin.Naming` | `12.0.0` | Transitive host/test | `expression` | `GPL-3.0-only` |
| `StyleCop.Analyzers` | `1.2.0-beta.556` | Build analyzer (`PrivateAssets=All`) | `expression` | `MIT` |
| `StyleCop.Analyzers.Unstable` | `1.2.0.556` | Transitive build analyzer | `expression` | `MIT` |
| `SerilogAnalyzer` | `0.15.0.0` | Build analyzer (`PrivateAssets=All`) | `legacyUrl` | `license: null`; `licenseUrl` points to `Suchiman/SerilogAnalyzer` `LICENSE` (Apache-2.0 in upstream repo; verify `.nuspec`) |
| `SmartAnalyzers.MultithreadingAnalyzer` | `1.1.31` | Build analyzer (`PrivateAssets=All`) | `legacyUrl` | `license: null`; `licenseUrl` points to `smartanalyzers/MultithreadingAnalyzer` `LICENSE` (MIT in upstream repo) |
| `Diacritics` | `4.1.8` | Transitive host/test | `file` (`LICENSE`) | `MIT` (`thomasgalliker/Diacritics.NET`) |
| `ICU4N` | `60.1.0-alpha.356` | Transitive host/test | `file` (`LICENSE.txt`) | `Apache-2.0` (`NightOwl888/ICU4N/`, with carried ICU/Unicode notices) |
| `ICU4N.Transliterator` | `60.1.0-alpha.356` | Transitive host/test | `file` (`LICENSE.txt`) | `Apache-2.0` (`NightOwl888/ICU4N/`, with carried ICU/Unicode notices) |
| `J2N` | `2.0.0` | Transitive host/test | `file` (`LICENSE.txt`) | `Apache-2.0` (`NightOwl888/J2N/`) |
| `Polly` | `8.7.0` | Transitive host/test | `expression` | `BSD-3-Clause` |
| `Polly.Core` | `8.7.0` | Transitive host/test | `expression` | `BSD-3-Clause` |
| `Microsoft.ApplicationInsights` | `2.23.0` | Transitive host/test | `expression` | `MIT` |
| `Microsoft.Bcl.AsyncInterfaces` | `6.0.0` | Transitive test (`xunit.v3.common`) | `expression` | `MIT` |
| `Microsoft.CodeCoverage` | `18.8.1` | Transitive test (`Microsoft.NET.Test.Sdk`) | `expression` | `MIT` |
| `Microsoft.EntityFrameworkCore` | `10.0.11` | Transitive host/test | `expression` | `MIT` |
| `Microsoft.EntityFrameworkCore.Abstractions` | `10.0.11` | Transitive host/test | `expression` | `MIT` |
| `Microsoft.EntityFrameworkCore.Analyzers` | `10.0.11` | Transitive host/test | `expression` | `MIT` |
| `Microsoft.EntityFrameworkCore.Relational` | `10.0.11` | Transitive host/test | `expression` | `MIT` |
| `Microsoft.Extensions.Caching.Abstractions` | `10.0.11` | Transitive host/test | `expression` | `MIT` |
| `Microsoft.Extensions.Caching.Memory` | `10.0.11` | Transitive host/test | `expression` | `MIT` |
| `Microsoft.Extensions.Caching.Memory` | `2.0.0` | Transitive host/test | `legacyUrl` | `license: null`; `licenseUrl` `aspnet/Home/2.0.0/LICENSE.txt` (`Apache-2.0`) |
| `Microsoft.Extensions.Configuration` | `10.0.11` | Transitive host/test | `expression` | `MIT` |
| `Microsoft.Extensions.Configuration.Abstractions` | `10.0.11` | Transitive host/test | `expression` | `MIT` |
| `Microsoft.Extensions.Configuration.Binder` | `10.0.11` | Transitive host/test | `expression` | `MIT` |
| `Microsoft.Extensions.DependencyInjection` | `10.0.11` | Transitive host/test | `expression` | `MIT` |
| `Microsoft.Extensions.DependencyInjection.Abstractions` | `10.0.11` | Transitive host/test | `expression` | `MIT` |
| `Microsoft.Extensions.Logging` | `10.0.11` | Transitive host/test | `expression` | `MIT` |
| `Microsoft.Extensions.Logging.Abstractions` | `10.0.11` | Transitive host/test | `expression` | `MIT` |
| `Microsoft.Extensions.Options` | `10.0.11` | Transitive host/test | `expression` | `MIT` |
| `Microsoft.Extensions.Primitives` | `10.0.11` | Transitive host/test | `expression` | `MIT` |
| `Microsoft.NET.Test.Sdk` | `18.8.1` | Direct test | `expression` | `MIT` |
| `Microsoft.Testing.Extensions.Telemetry` | `1.9.1` | Transitive test | `expression` | `MIT` |
| `Microsoft.Testing.Extensions.TrxReport.Abstractions` | `1.9.1` | Transitive test | `expression` | `MIT` |
| `Microsoft.Testing.Platform` | `1.9.1` | Transitive test | `expression` | `MIT` |
| `Microsoft.Testing.Platform.MSBuild` | `1.9.1` | Transitive test | `expression` | `MIT` |
| `Microsoft.TestPlatform.ObjectModel` | `18.8.1` | Transitive test | `expression` | `MIT` |
| `Microsoft.TestPlatform.TestHost` | `18.8.1` | Transitive test | `expression` | `MIT` |
| `Microsoft.Win32.Registry` | `5.0.0` | Transitive host/test | `expression` | `MIT` |
| `NEbml` | `1.1.0.5` | Transitive host/test | `expression` | `MIT` |
| `xunit.analyzers` | `1.27.0` | Transitive test | `expression` | `Apache-2.0` |
| `xunit.runner.visualstudio` | `3.1.5` | Direct test (`PrivateAssets=all`) | `expression` | `Apache-2.0` |
| `xunit.v3` | `3.2.2` | Direct test | `expression` | `Apache-2.0` |
| `xunit.v3.assert` | `3.2.2` | Transitive test | `expression` | `Apache-2.0` |
| `xunit.v3.common` | `3.2.2` | Transitive test | `expression` | `Apache-2.0` |
| `xunit.v3.core.mtp-v1` | `3.2.2` | Transitive test | `expression` | `Apache-2.0` |
| `xunit.v3.extensibility.core` | `3.2.2` | Transitive test | `expression` | `Apache-2.0` |
| `xunit.v3.mtp-v1` | `3.2.2` | Transitive test | `expression` | `Apache-2.0` |
| `xunit.v3.runner.common` | `3.2.2` | Transitive test | `expression` | `Apache-2.0` |
| `xunit.v3.runner.inproc.console` | `3.2.2` | Transitive test | `expression` | `Apache-2.0` |

---

### 3.3 Workspace Browser & OpenSpec Tooling (Out-of-Band Dev Environment Only)

These tooling packages live in the outer workspace environment (not in `web-src/package.json`, `Jellyfin.Plugin.JellyChat.csproj`, or any shipped plugin artifact):

- **Browser tooling:** **2** components — `2 Apache-2.0`.
- **OpenSpec tooling:** **66** components — `54 MIT`, `7 ISC`, `4 BlueOak-1.0.0`, `1 BSD-3-Clause`.

---

## 4. Known Audit Gaps & Warnings

1. **Legacy NuGet `licenseUrl` packages (3):** `Microsoft.Extensions.Caching.Memory` (`2.0.0`), `SmartAnalyzers.MultithreadingAnalyzer` (`1.1.31`), and `SerilogAnalyzer` (`0.15.0.0`) have `licenseType: null` and `license: null` in `.local/inputs/license-inventory.json`. Upstream repositories indicate `Apache-2.0` for `aspnet/Home` `2.0.0` and `MIT` for `SmartAnalyzers.MultithreadingAnalyzer`; `SerilogAnalyzer` `0.15.0.0` links to `https://github.com/Suchiman/SerilogAnalyzer/blob/master/LICENSE` (`Apache-2.0` in upstream repository, not embedded in `.nuspec`), so automated checks flag it unless verified from the restored `.nupkg`.
2. **Embedded NuGet `LICENSE` / `NOTICE` files (4):** `Diacritics` (`4.1.8`), `ICU4N` (`60.1.0-alpha.356`), `ICU4N.Transliterator` (`60.1.0-alpha.356`), and `J2N` (`2.0.0`) declare `licenseType: "file"` in NuGet metadata. Their raw `.nupkg` license/notice text files are not stored inside this worktree because those packages are not redistributed in the plugin ZIP. If any distribution changes to bundle Jellyfin server dependencies directly, extract and include their `.nupkg` `LICENSE*` and carried `NOTICE*` files (including ICU/Unicode notices from `ICU4N`).
3. **External workspace locks (`browser` / `openspec`):** Their lockfiles are outside this isolated worktree, so local worktree audit tooling validates `web-src/package-lock.json` and `.local/inputs/license-inventory.json` directly and records the workspace counts as externally supplied evidence.
4. **Build & test verification pending:** After edits in this worktree, `web-src` build/tests, `scripts/license-audit.test.mjs`, and `dotnet test` must be executed locally to verify the updated bundle and packaging outputs.
