# Changelog

All notable changes to JellyChat Calls will be documented in this file.

Releases use the namespaced `calls-v<semver>` tag format and map monotonically to 4-part Jellyfin plugin versions.

## [0.1.0-alpha.4](https://github.com/barnolacesc/jellychat-calls/compare/calls-v0.1.0-alpha.3...calls-v0.1.0-alpha.4) (2026-12-27)

This is an experimental preview for Jellyfin 12.x. Jellyfin displays plugin version `0.1.0.1004`.

- Call controls hide after four seconds during playback. Tap the call window, move the pointer over it or tab to a control to bring them back.
- Remote audio can start as soon as its track arrives, even if video is already playing.
- Drag the diagonal grip with a finger or mouse to resize both cameras together. You can also use the arrow keys or **Size** in the speaker menu. The opposite corner stays fixed and the browser remembers your preferred width.
- In portrait playback, the call window leaves room for visible subtitles. Resizing keeps playback and the call running.
- During a call in fullscreen playback, the page behind the player turns black. Jellyfin’s background returns on exit. This change covers the web page only. The reported white strip in Chrome on a physical iPad still needs verification.

The update preserves the existing call settings and STUN/TURN configuration. It includes [development dependency updates](https://github.com/barnolacesc/jellychat-calls/pull/11).

Use trusted HTTPS on a private test server. Production use is discouraged during alpha. A two-home pilot of this build and TURN TLS verification on physical Safari devices are pending. Review the [runtime image risks](https://github.com/barnolacesc/jellychat-calls/blob/main/docs/runtime-image-security.md).

Back up the plugin configuration before upgrading. Install from the [experimental catalog](https://raw.githubusercontent.com/barnolacesc/jellychat-calls/main/catalog/preview/manifest.json) or verify the manual ZIP against its SHA-256 sidecar. Restart Jellyfin and reload both browsers. See [installation and rollback](https://github.com/barnolacesc/jellychat-calls#install-upgrade-and-rollback).

See the [call window changes and test results](https://github.com/barnolacesc/jellychat-calls/pull/10).

## [0.1.0-alpha.3](https://github.com/barnolacesc/jellychat-calls/compare/calls-v0.1.0-alpha.1...calls-v0.1.0-alpha.3) (2026-11-29)

This is an experimental preview for Jellyfin 12.x. Jellyfin displays plugin version `0.1.0.1003`. It carries the call-control improvements prepared for alpha.2. Alpha.2 has a protected source tag and was never published.

- Both participants see an avatar when either viewer turns off their camera. Call audio and synchronized playback continue independently.
- A red handset identifies **End call** in expanded and collapsed overlays. The control is keyboard-accessible and has a larger touch target.
- Release verification checks the plugin ZIP and corresponding source against the exact build before publication approval.

Use a private test server with trusted HTTPS. Production use is discouraged during alpha. Real-world two-home testing of this build and physical Safari TURN TLS verification are pending. Review the [documented runtime image risks](https://github.com/barnolacesc/jellychat-calls/blob/main/docs/runtime-image-security.md). Private watch-party access remains deferred. Manage SyncPlay access through Jellyfin's per-user permissions.

Add the [experimental catalog](https://raw.githubusercontent.com/barnolacesc/jellychat-calls/main/catalog/preview/manifest.json) under **Dashboard → Plugins → Repositories** in Jellyfin 12.x. Install JellyChat Calls, restart Jellyfin, and refresh both viewers' browsers. For a manual install, verify the ZIP against its SHA-256 sidecar. See [installation and rollback](https://github.com/barnolacesc/jellychat-calls#install-upgrade-and-rollback).

### Bug Fixes

* **release:** verify build digests before publication ([94c2f28](https://github.com/barnolacesc/jellychat-calls/commit/94c2f28239f0cc22ca3b71a66d06d4c560001972))

## [0.1.0-alpha.2](https://github.com/barnolacesc/jellychat-calls/compare/calls-v0.1.0-alpha.1...calls-v0.1.0-alpha.2) (2026-11-29)

This candidate was tagged and superseded by alpha.3 before publication. Its Jellyfin plugin version was `0.1.0.1002`.

- Both participants see an avatar when either viewer turns off their camera. Call audio and synchronized playback continue independently.
- A red handset identifies **End call** in expanded and collapsed overlays. The control is keyboard-accessible and has a larger touch target.

Private watch-party access remains deferred. Manage SyncPlay access through Jellyfin's per-user permissions.

Use a private test server with trusted HTTPS and review the [documented runtime image risks](https://github.com/barnolacesc/jellychat-calls/blob/main/docs/runtime-image-security.md). Production use is discouraged during alpha. Real-world alpha.2 testing across two homes and physical Safari TURN TLS verification are pending. [Installation and rollback](https://github.com/barnolacesc/jellychat-calls#install-upgrade-and-rollback)

For a private pilot, add the [experimental catalog](https://raw.githubusercontent.com/barnolacesc/jellychat-calls/main/catalog/preview/manifest.json) in **Dashboard → Plugins → Repositories** on Jellyfin 12.x. Install JellyChat Calls, restart Jellyfin, and refresh both viewers' browsers. For a manual install, verify the ZIP against its SHA-256 sidecar.

### Bug Fixes

* **calls:** show camera-off avatars and clarify hang-up ([8b4c985](https://github.com/barnolacesc/jellychat-calls/commit/8b4c985189f64f807f2b2f4ff86783ec8a2855c7))
* **ci:** validate populated Jellyfin catalogs ([#1](https://github.com/barnolacesc/jellychat-calls/issues/1)) ([c5a1505](https://github.com/barnolacesc/jellychat-calls/commit/c5a150504e4d8ed06974a72252749d3b56d51037))

## [0.1.0-alpha.1]

This is the first **experimental alpha** of JellyChat Calls. It requires **Jellyfin 12.x** (plugin ABI `12.0.0.0`, package version `0.1.0.1001`). Production use is not recommended. The real-world two-home pilot is pending, and TURN over TLS has yet to be verified on physical macOS or iOS Safari devices. [Outstanding runtime image security risks](https://github.com/barnolacesc/jellychat-calls/blob/main/docs/runtime-image-security.md) apply to the documented Jellyfin, Coturn, and Caddy lab images.

### What's included

- Opt-in two-person WebRTC calls alongside SyncPlay room chat. Calling is disabled by default.
- Camera and microphone controls, explicit capture consent, a movable video overlay, and independent call and playback volume.
- Optional TURN relay with short-lived credentials and a relay-only mode that fails closed if the relay configuration is unusable.

### Install in an isolated Jellyfin 12.x instance

1. If the original JellyChat plugin is installed, back up its configuration, uninstall it, and restart Jellyfin.
2. In **Dashboard → Plugins → Repositories**, add the [experimental catalog](https://raw.githubusercontent.com/barnolacesc/jellychat-calls/main/catalog/preview/manifest.json). Install **JellyChat Calls** from the catalog and restart Jellyfin.
3. To test video calls, enable calling in the plugin's settings and use a Jellyfin Web session over trusted HTTPS. See the [installation and rollback instructions](https://github.com/barnolacesc/jellychat-calls#install-upgrade-and-rollback) and [TURN configuration guide](https://github.com/barnolacesc/jellychat-calls/blob/main/docs/calls.md).

For manual installation, verify the plugin ZIP against its SHA-256 sidecar before extracting it. The corresponding source archive and its checksum are attached to this release.
