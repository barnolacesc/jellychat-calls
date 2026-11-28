<p align="center"><img src="assets/brand/jellychat-256.png" width="128" height="128" alt="JellyChat logo"></p>

# JellyChat Calls

**Watch together. Chat and call in sync.**

Two-person WebRTC video calling and room chat for Jellyfin 12 SyncPlay watch parties. JellyChat Calls runs inside Jellyfin, uses the SyncPlay group as the room, and requires no extra signaling server, database, reverse proxy, or Kubernetes cluster.

JellyChat Calls is an independent GPLv3 derivative of [`itsmeares/jellychat`](https://github.com/itsmeares/jellychat).

| Violet, docked (chat UI) | Glass, floating (chat UI) |
| --- | --- |
| ![JellyChat in the Violet theme, docked next to the player](assets/screenshot-violet.png) | ![JellyChat in the Glass theme, floating over the player](assets/screenshot-glass.png) |

Film: "Big Buck Bunny", (c) 2008 Blender Foundation, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).

> **Call screenshots pending:** Video call UI screenshots will be linked here after they are captured from an independently verified, clean disposable run using `scripts/screenshots.mjs`.

## Features

- **Opt-in two-person video calls (off by default):**
  - Invite another active participant in your SyncPlay room from the chat header's video button.
  - Explicit recipient accept/decline and explicit pre-capture device selection before camera or microphone access is requested.
  - Draggable, corner-snapping, collapsible picture-in-picture overlay with independent call and movie volume/mute controls.
  - Built-in signaling over `/JellyChat/Calls` in server memory (no external signaling service or extra port).
  - Optional server-configured Coturn TURN relay support via mounted secret file (`TurnUrls` + `TurnSecretFile` or environment variables), issuing short-lived HMAC credentials only after a call is accepted.
  - **Planned in parallel:** optional STUN server configuration and relay-only ICE mode (`iceTransportPolicy: "relay"`) alongside server secret-file TURN.
- **SyncPlay room chat:**
  - Replies, copy, jump-to-original, typing indicators, quick floating emoji reactions, searchable emoji picker, favorites, and playback activity rows.
  - Violet, Glass, and admin Custom themes; docked or floating layouts; `C` keyboard shortcut; per-room owner password; responsive desktop, tablet, and phone layouts.

## Replacing original JellyChat

> [!IMPORTANT]
> **Uninstall original `itsmeares/jellychat` before installing JellyChat Calls.**
> JellyChat Calls uses the same plugin ID, `/JellyChat/*` HTTP routes, and `/JellyChat/Assets/*` asset names (`jellychat.js`, `jellychat.css`). Running both plugins at the same time causes route and asset conflicts.
>
> There is **no automatic migration** of plugin settings or room passwords between separate installations. Before uninstalling the original plugin, back up any Custom CSS or admin settings you want to keep. Room passwords live in memory only and reset when a room empties or Jellyfin restarts.

## Installation

> [!NOTE]
> **No public release URLs yet:** Replace the `<PLACEHOLDER_*>` values below once public repository releases are published.

### Repository install (placeholder)

Add the plugin repository in Jellyfin:

```text
Dashboard -> Plugins -> Repositories -> Add
```

```text
Repository Name: JellyChat Calls
Repository URL: <PLACEHOLDER_MANIFEST_URL>
```

Save the repository, install `JellyChat`, and restart Jellyfin.

### Manual install

Download the release ZIP compatible with Jellyfin `12.x` from `<PLACEHOLDER_RELEASES_URL>`, extract it into a Jellyfin plugin folder named `JellyChat`, then restart Jellyfin.

Common plugin folder locations include:

```text
Windows: C:\ProgramData\Jellyfin\Server\plugins\JellyChat
Linux:   /var/lib/jellyfin/plugins/JellyChat
macOS:   ~/.local/share/jellyfin/plugins/JellyChat
```

Use the plugin directory for your Jellyfin server data path if it differs.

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

## Admin settings

Open **Dashboard -> Plugins -> JellyChat**.

- **Theme.** Choose the default theme (`Violet`, `Glass`, or `Custom`) with live preview.
- **Behavior.** Default layout, message side, message style, hide-while-watching, `C` shortcut, and **Let users change their look**.
- **Calls.** **Off by default.** Enable two-person video calls (`CallsEnabled`), optional `turn:` / `turns:` relay URLs (`TurnUrls`, up to 4), and server-side Coturn secret file path (`TurnSecretFile`, at least 32 characters). Environment variables (`JELLYCHAT_CALLS_ENABLED`, `JELLYCHAT_TURN_URLS`, `JELLYCHAT_TURN_SECRET_FILE`) override saved settings when set. See [Calls & TURN Setup](docs/calls.md).
- **Advanced.** Custom CSS loaded after the theme (`--jc-*` variables).

## Privacy, security, and storage

- **In-memory only:** Chat events (last 200 per room), room passwords, and active call state/signaling stay in Jellyfin server memory only and are discarded when participants leave or the server restarts.
- **Turn credentials:** When TURN is configured, Jellyfin reads the static secret from `TurnSecretFile` on the server and issues 10-minute HMAC credentials only to verified participants after call acceptance. The secret file itself is never sent to browsers.
- **Peer IP visibility:** Direct ICE shares IP candidates between call participants. A relay-only ICE option (planned in parallel with optional STUN) will keep peer IPs hidden from each other while still traversing the configured TURN relay; see [Calls & TURN Setup](docs/calls.md) for privacy and topology trade-offs.

## Compatibility and test scope

- **Jellyfin server:** Targets the Jellyfin `12.0.0.0` plugin ABI; lab-tested on Jellyfin `12.0` and `12.4`.
- **Web browsers (lab-tested):** Chromium, Firefox, and Linux WebKit in a lab environment.
- **Not yet tested:** Physical macOS/iOS Safari and physical two-home (cross-NAT WAN) calls have not been tested yet.
- **Deployment templates:** The Coturn examples under [examples/coturn/](examples/coturn/README.md) are unverified reference templates and have not been tested on live hosts or a cluster.

| Client | Support |
| --- | --- |
| Jellyfin Web (desktop browsers) | Supported (lab-tested on Chromium, Firefox, Linux WebKit). |
| Jellyfin Desktop and Jellium | Supported for chat; call behavior depends on the embedded webview's WebRTC/media support. |
| Tablet and phone browsers | Chat supported (portrait bottom sheet and landscape); WebRTC calls depend on browser media/fullscreen limits. |
| Official Jellyfin iOS app | Chat works outside playback only; native video playback does not allow web overlays. |

Other native Jellyfin clients that do not use Jellyfin Web are not targets.

## Documentation

- [Calls & TURN Setup](docs/calls.md): opt-in call config, packet/port/NAT flow, TLS/quota/privacy/security trade-offs, and platform differences.
- [TURN Deployment Examples](examples/coturn/README.md): generic Coturn templates for Linux, Docker Compose, and Kubernetes.
- [Development](docs/development.md): repo layout, frontend build, .NET publish, local deploy, and tests.
- [Release](docs/release.md): version bump, build, zip packaging, GitHub release asset, and manifest update flow.
- [Troubleshooting](docs/troubleshooting.md): chat, calls, TURN, reverse proxy checks, and `JellyChat.debug()`.
- [Contributing](.github/CONTRIBUTING.md): what fits, PR titles, and the checks to run.
- [Security](.github/SECURITY.md): vulnerability reporting status and scope.

## Acknowledgements

JellyChat Calls is an independent GPLv3 derivative of [`itsmeares/jellychat`](https://github.com/itsmeares/jellychat).

Upstream JellyChat started as a fork of [`AbhayVAshokan/jellyfin-syncplay-chat`](https://github.com/AbhayVAshokan/jellyfin-syncplay-chat), and added the JellyChat-owned room event backend, React/Vite injected frontend, self-contained Jellyfin Web injection, and responsive layouts. JellyChat Calls builds on that foundation with opt-in two-person WebRTC calling, in-memory call signaling, and optional server-side TURN credential issuance.

## AI-assisted development

Parts of JellyChat Calls and its documentation were developed with AI coding tools under human direction, architecture review, and verification.

## License

This repository is distributed under the GNU General Public License v3.0 ([`LICENSE`](LICENSE)). As a modified derivative of `itsmeares/jellychat`, all modified files remain under GPL-3.0 with required copyright and license notices preserved.
