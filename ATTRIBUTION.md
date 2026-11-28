# Attribution and Branding Notices

## 1. Project Provenance & Upstream Ancestry

JellyChat is licensed under the **GNU General Public License v3.0** ([LICENSE](LICENSE)), which remains unchanged at the repository root.

Its documented Git ancestry includes:

- **`c354552`:** Initial plugin scaffold derived from the GPL-3.0 Jellyfin plugin template (`jellyfin/jellyfin-plugin-template`).
- **`1117f4c`:** Upstream `AbhayVAshokan/jellyfin-syncplay-chat` commit that briefly included an MIT License notice (`Copyright (c) 2026 Abhay V Ashokan`).
- **`c760538`:** Reinstated GPL-3.0 in root `LICENSE`.

To preserve applicable historical copyright and permission notices for retained or derived upstream template/code portions, the verbatim historical MIT notice from commit `1117f4c` is kept in [licenses/MIT-AbhayVAshokan-2026.txt](licenses/MIT-AbhayVAshokan-2026.txt).

Thanks to [AbhayVAshokan/jellyfin-syncplay-chat](https://github.com/AbhayVAshokan/jellyfin-syncplay-chat) and the Jellyfin community for the starting point.

---

## 2. Jellyfin Branding Attribution & Non-Affiliation

- **Trademark / Name Attribution:** "Jellyfin" is a name and mark of the **Jellyfin Project** (`https://jellyfin.org/`). References to Jellyfin, Jellyfin Server, Jellyfin Web, and SyncPlay in JellyChat documentation and configuration pages describe interoperability and plugin compatibility.
- **No Official Affiliation:** JellyChat is an independent third-party community plugin. It is **not** an official Jellyfin project, and it is **not** affiliated with, endorsed by, sponsored by, or maintained by the Jellyfin Project.
- **Project Icon & Brand Assets:** `assets/icon.png` and `assets/brand/jellychat-256.png` are custom JellyChat chat-bubble artwork and do not reproduce the official Jellyfin logo mark.

---

## 3. Media & Screenshot Attribution (`assets/`)

The repository screenshots (`assets/screenshot-violet.png`, `assets/screenshot-glass.png`) show JellyChat running inside Jellyfin Web alongside playback frames from:

- **Film:** *"Big Buck Bunny"*
- **Copyright:** `(c) 2008 Blender Foundation`
- **License:** Creative Commons Attribution 3.0 Unported ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/))

If you redistribute those screenshots (for example in documentation, mirrors, or release announcements), you must retain the `"Big Buck Bunny", (c) 2008 Blender Foundation, CC BY 3.0` attribution, include the CC BY 3.0 license link, and note if the images were cropped or modified. These screenshots are not packaged inside the compiled plugin ZIP.

---

## 4. Bundled Web Runtime Attribution

The compiled frontend script (`Jellyfin.Plugin.JellyChat/Web/jellychat.js`) bundles the following runtime MIT-licensed libraries from Meta Platforms, Inc. and affiliates:

- `react` (`19.2.7`, including `react/jsx-runtime`) — [licenses/MIT-react-19.2.7.txt](licenses/MIT-react-19.2.7.txt)
- `react-dom` (`19.2.7`, including `react-dom/client`) — [licenses/MIT-react-dom-19.2.7.txt](licenses/MIT-react-dom-19.2.7.txt)
- `scheduler` (`0.27.0`) — [licenses/MIT-scheduler-0.27.0.txt](licenses/MIT-scheduler-0.27.0.txt)

---

## 5. Compiled Plugin ZIP & Corresponding Source

Compiled plugin releases (`Jellyfin.Plugin.JellyChat_<version>.zip`) ship `LICENSE`, `ATTRIBUTION.md`, `THIRD_PARTY_NOTICES.md`, and `licenses/` alongside `Jellyfin.Plugin.JellyChat.dll` and `Web/jellychat.{js,css}`. Complete Corresponding Source for each release tag is provided in the source repository alongside the release distribution under GPL-3.0 Section 6(d). For the full dependency-license inventory and metadata caveats, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
