<p align="center"><img src="assets/brand/jellychat-256.png" width="128" height="128" alt="JellyChat logo"></p>

# JellyChat Calls

**Watch together. Chat and call in sync.**

Two-person WebRTC video calling and room chat for Jellyfin 12 SyncPlay watch parties. JellyChat Calls runs inside Jellyfin, uses the SyncPlay group as the room, and requires no extra signaling server, database, reverse proxy, or Kubernetes cluster.

> [!WARNING]
> **Experimental alpha. Requires Jellyfin 12.x.** Use an isolated test instance. Production use is not recommended. A two-home pilot is pending, and TURN over TLS is unverified on physical Safari devices. Review the [outstanding runtime image security risks](docs/runtime-image-security.md) before testing.

JellyChat Calls is an independent GPLv3 derivative of [`itsmeares/jellychat`](https://github.com/itsmeares/jellychat) with its own plugin identity (GUID `8cad27a9-36a6-4fa4-82a9-95a77ecf9ee8`, assembly `Jellyfin.Plugin.JellyChatCalls`) while keeping the existing `/JellyChat/*` HTTP routes and `/JellyChat/Assets/*` assets.

| Violet, docked (chat UI) | Glass, floating (chat UI) |
| --- | --- |
| ![JellyChat in the Violet theme, docked next to the player](assets/screenshot-violet.png) | ![JellyChat in the Glass theme, floating over the player](assets/screenshot-glass.png) |

Film: "Big Buck Bunny", (c) 2008 Blender Foundation, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).

### Video calls (synthetic lab preview)

![A call enlarged to 480 pixels wide in the upper left of the Jellyfin player. The resize grip is in the lower right of the call window. Chat is docked on the right.](assets/calls-lab.png)

*Captured in a disposable Jellyfin 12.4 Chromium session with synthetic media after [resizing the call window](#resize-the-call-window) from 320 to 480 pixels.*

Quick navigation: [Install, Upgrade & Rollback](#install-upgrade-and-rollback) · [Compatibility](#compatibility-and-verification-scope) · [Architecture](docs/architecture.md) · [Calls & TURN Setup](docs/calls.md) · [Generic Coturn Examples](examples/coturn/README.md) · [Troubleshooting](docs/troubleshooting.md) · [Release](docs/release.md) · [Phase 5 Publication Checklist](docs/phase5-publication-checklist.md)

## Features

- **Opt-in two-person video calls (`CallsEnabled` off by default; chat-only behavior unchanged):**
  - Invite another active participant in your SyncPlay room from the chat header's video button.
  - Explicit recipient accept/decline and explicit pre-capture device selection before camera or microphone access is requested.
  - Move, resize, snap to a corner or collapse the picture-in-picture call window. Adjust call and movie volume separately.
  - Built-in signaling over `/JellyChat/Calls` in server memory (no external signaling service or extra port).
  - Implemented admin ICE/TURN controls: optional STUN (`StunUrls`), optional Coturn TURN relay via server-mounted secret file (`TurnUrls` + `TurnSecretFile`), and relay-only ICE (`TurnRelayOnly`, which **fails closed** when valid TURN relay URLs and a readable secret file are not configured).
- **SyncPlay room chat:**
  - Replies, copy, jump-to-original, typing indicators, quick floating emoji reactions, searchable emoji picker, favorites, and playback activity rows.
  - Violet, Glass, and admin Custom themes; docked or floating layouts; `C` keyboard shortcut; per-room owner password; responsive desktop, tablet, and phone layouts.

## Install, Upgrade, and Rollback

> [!IMPORTANT]
> **Uninstall original `itsmeares/jellychat` before installing JellyChat Calls.**
> Although JellyChat Calls uses a distinct plugin GUID (`8cad27a9-36a6-4fa4-82a9-95a77ecf9ee8`) and assembly (`Jellyfin.Plugin.JellyChatCalls`), it keeps the existing `/JellyChat/*` HTTP routes and `/JellyChat/Assets/*` names (`jellychat.js`, `jellychat.css`). While the runtime can suppress duplicate frontend injection, **coexistence of both plugins is unsupported**.
>
> **Back up both configurations.** There is **no automatic migration** of plugin settings or room passwords. Before uninstalling or switching, back up your existing plugin XML configuration (and any Custom CSS). Room passwords live in memory only and reset when a room empties or Jellyfin restarts.

### Install

1. **Remove original JellyChat first (if installed):** Uninstall `JellyChat` (`itsmeares/jellychat`) from **Dashboard -> Plugins** (or remove its plugin folder) and restart Jellyfin.
2. **Manual install:** Download the ZIP and its `.zip.sha256` file from [GitHub Releases](https://github.com/barnolacesc/jellychat-calls/releases). Verify the ZIP using `sha256sum -c <checksum-file>` or compare it with the SHA-256 printed by `Get-FileHash <zip-file> -Algorithm SHA256` in PowerShell. Stop Jellyfin before extracting the ZIP into a new folder inside its plugins directory (for example `JellyChatCalls`):

```text
Windows: C:\ProgramData\Jellyfin\Server\plugins\JellyChatCalls
Linux:   /var/lib/jellyfin/plugins/JellyChatCalls
macOS:   ~/.local/share/jellyfin/plugins/JellyChatCalls
```

3. **Catalog install (alternative):** Add the [experimental preview manifest](https://raw.githubusercontent.com/barnolacesc/jellychat-calls/main/catalog/preview/manifest.json) under **Dashboard → Plugins → Repositories → Add**, then install **JellyChat Calls** from the catalog.
4. **Restart Jellyfin** and reload Jellyfin Web in open browsers.

### Upgrade

- **From original `itsmeares/jellychat`:** Back up your original JellyChat plugin configuration and Custom CSS, uninstall the original plugin, restart Jellyfin, install **JellyChat Calls**, restart Jellyfin, and re-apply your backed-up theme/behavior/CSS settings manually.
- **Between JellyChat Calls releases:** Back up your plugin configuration XML, update via the catalog or replace the plugin files while Jellyfin is stopped, then restart Jellyfin and reload Jellyfin Web.

### Rollback

1. Back up your current JellyChat Calls plugin configuration XML.
2. Uninstall **JellyChat Calls** in **Dashboard -> Plugins** (or remove its plugin folder) and restart Jellyfin.
3. Reinstall the prior plugin version (or original `itsmeares/jellychat` if rolling back to it), restore its backed-up configuration XML, restart Jellyfin, and reload Jellyfin Web.

## Usage

### Chat

1. Join or create a SyncPlay group.
2. Open JellyChat from the header button, the player button, or by pressing `C`.
3. Send messages, reply, react with emoji, and adjust personal look preferences from the gear icon.

The SyncPlay group creator owns the room and can set, change, or remove a room password in chat settings. The password protects JellyChat chat and call controls, not SyncPlay playback. When the owner leaves, ownership passes to the earliest remaining participant.

### Video calls (when enabled by an admin)

1. Ensure Jellyfin Web is served over a secure context (`https://`, or `http://localhost` for local testing) so the browser allows camera and microphone access.
2. Open the chat panel and select the **video camera** icon in the header.
3. Choose an active SyncPlay participant and select **Call**.
4. The recipient accepts or declines. Once accepted, each participant selects their camera/microphone and selects **Start camera & mic** to connect.

#### Resize the call window

Starting with alpha.4, the call controls hide after four seconds of inactivity during playback. Both cameras stay visible. Tap the call window, move the pointer over it or press `Tab` to focus a call control. The controls stay visible while you resize, move the window, adjust settings or use the keyboard.

Drag the diagonal grip with a finger or mouse to resize both camera views together. The opposite corner stays in place. On a portrait phone, the window stops above visible subtitles.

You can also open the speaker menu and use **Size** (−, **Reset**, +), or focus the grip and use the arrow keys. The browser remembers your preferred width when storage is available. Choose **Reset** or press `R` on the grip to restore the default.

## Admin settings

Open **Dashboard -> Plugins -> JellyChat** (or **JellyChat Calls**).

- **Theme.** Choose the default theme (`Violet`, `Glass`, or `Custom`) with live preview.
- **Behavior.** Default layout, message side, message style, hide-while-watching, `C` shortcut, and **Let users change their look**.
- **Calls.** **Off by default (`CallsEnabled = false`).** When off, ordinary SyncPlay chat-only behavior is unchanged. Configurable options:
  - `CallsEnabled` (`JELLYCHAT_CALLS_ENABLED`)
  - `StunUrls` (`JELLYCHAT_STUN_URLS`) — optional STUN endpoints
  - `TurnRelayOnly` (`JELLYCHAT_TURN_RELAY_ONLY`) — forces relay-only ICE and fails closed when TURN is missing or invalid
  - `TurnUrls` (`JELLYCHAT_TURN_URLS`) — up to 4 `turn:` / `turns:` relay URLs
  - `TurnSecretFile` (`JELLYCHAT_TURN_SECRET_FILE`) — server file path to the Coturn static-auth-secret (at least 32 characters)
  See [Calls & TURN Setup](docs/calls.md).
- **Advanced.** Custom CSS loaded after the theme (`--jc-*` variables).

## Privacy, security, and storage

- **In-memory only:** Chat events (last 200 per room), room passwords, and active call state/signaling stay in Jellyfin server memory only and are discarded when participants leave or the server restarts.
- **TURN credentials:** When TURN is configured, Jellyfin reads the static secret from `TurnSecretFile` on the server and issues 10-minute HMAC credentials only to verified participants after call acceptance. The secret file itself is never sent to browsers.
- **Peer IP visibility & fail-closed relay:** Direct ICE and `StunUrls` exchange peer IP candidates between participants. Enabling `TurnRelayOnly` configures `iceTransportPolicy: "relay"` so peers do not share host/reflexive IPs with each other, and **fails closed** if `TurnUrls` or `TurnSecretFile` is unavailable (preventing silent fallback to direct peer IPs). Even in relay-only mode, the TURN server observes both peer IP addresses, ports, timestamps, and byte volumes; WebRTC media remains end-to-end encrypted via DTLS-SRTP. See [Calls & TURN Setup](docs/calls.md).

## Compatibility and verification scope

- **Jellyfin 12.0 (`12.0.0.0` ABI):** Plugin injection, auth, SyncPlay, chat, and the security suite passed in lab; the WebRTC media matrix ran on `12.4` rather than `12.0`.
- **Jellyfin 12.4 (lab media matrix with synthetic media):**
  - **Chromium & Firefox:** Decoded bidirectional audio and video over direct, TURN UDP, and TURN TLS.
  - **Linux WebKit:** Decoded bidirectional audio and video over direct and TURN UDP; TURN TLS failed because the tested Linux WebKit ICE stack rejected the lab CA. Physical Safari remains unverified.
- **Pending field testing:** Physical macOS/iOS Safari TURN TLS and the two-home (cross-NAT WAN) pilot.
- **Dev & deployment templates:** Disposable Caddy (for local HTTPS) and optional Coturn in local test setups are dev tooling only—not personal or production infrastructure. The Coturn examples under [examples/coturn/](examples/coturn/README.md) are unverified reference templates and have not been tested on live hosts or a cluster.

| Client / Matrix | Lab / Support Status |
| --- | --- |
| Jellyfin `12.0` server (injection, auth, SyncPlay, chat, security) | Passed in lab (media matrix not run on `12.0`). |
| Jellyfin Web — Chromium & Firefox (`12.4` lab) | Bidirectional audio/video decoded over direct, TURN UDP, and TURN TLS. |
| Jellyfin Web — Linux WebKit (`12.4` lab, synthetic media) | Bidirectional audio/video decoded over direct and TURN UDP; TURN TLS failed because the tested Linux WebKit ICE stack rejected the lab CA. Physical Safari remains unverified. |
| Jellyfin Desktop and Jellium | Supported for chat; call behavior depends on the embedded webview's WebRTC/media support. |
| Tablet and phone browsers | Chat supported (portrait bottom sheet and landscape); WebRTC calls depend on browser media/fullscreen limits and lack physical Safari verification. |
| Official Jellyfin iOS app | Chat works outside playback only; native video playback does not allow web overlays. |

Other native Jellyfin clients that do not use Jellyfin Web are not targets.

## Documentation

- [Architecture](docs/architecture.md): topology diagram, Jellyfin auth/SyncPlay scoping, STUN/TURN & independent media plane, privacy trust boundaries, and assumptions.
- [Calls & TURN Setup](docs/calls.md): opt-in call config, `StunUrls`/`TurnRelayOnly`/`TurnUrls`/`TurnSecretFile`, packet/port/NAT flow, TLS/quota/privacy/security trade-offs, and platform differences.
- [TURN Deployment Examples](examples/coturn/README.md): generic Coturn templates for Linux, Docker Compose, and Kubernetes.
- [Development](docs/development.md): single-repo layout, frontend build, .NET publish, disposable dev deploy, and tests.
- [Release](docs/release.md): `calls-v` namespace, four-part version mapping, standalone catalogs (`catalog/stable/manifest.json`, `catalog/preview/manifest.json`), `packaging/README.md`, and approval gates.
- [Phase 5 Publication Checklist](docs/phase5-publication-checklist.md): candidate private approval, automated checks, real pilot, and repository setup gates before public release.
- [Troubleshooting](docs/troubleshooting.md): upgrade/rollback conflicts, chat, calls, fail-closed TURN, reverse proxy checks, and `JellyChat.debug()`.
- [Contributing](.github/CONTRIBUTING.md): scope, PR titles, and the checks to run.
- [Security](.github/SECURITY.md): vulnerability reporting status and scope.
- [Code of Conduct](CODE_OF_CONDUCT.md): community standards and enforcement guidelines.

## Acknowledgements

JellyChat Calls is an independent GPLv3 derivative of [`itsmeares/jellychat`](https://github.com/itsmeares/jellychat).

Upstream JellyChat started as a fork of [`AbhayVAshokan/jellyfin-syncplay-chat`](https://github.com/AbhayVAshokan/jellyfin-syncplay-chat), and added the JellyChat-owned room event backend, React/Vite injected frontend, self-contained Jellyfin Web injection, and responsive layouts. JellyChat Calls builds on that foundation with a distinct plugin identity, opt-in two-person WebRTC calling, in-memory call signaling, STUN/TURN options, and fail-closed relay-only policy support.

## AI-assisted development

Parts of JellyChat Calls and its documentation were developed with AI coding tools under human direction, architecture review, and verification.

## Maintainer and license

[JellyChat Calls](https://github.com/barnolacesc/jellychat-calls) was created and is maintained by Francesc Barnola ([@barnolacesc](https://github.com/barnolacesc)). See [Attribution](ATTRIBUTION.md) for project responsibilities and upstream credits.

This repository is distributed under the GNU General Public License v3.0 ([`LICENSE`](LICENSE)). As a modified derivative of `itsmeares/jellychat`, all modified files remain under GPL-3.0 with required copyright and license notices preserved.
