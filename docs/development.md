# Development

JellyChat Calls is a .NET 10 Jellyfin server plugin (distinct plugin GUID `8cad27a9-36a6-4fa4-82a9-95a77ecf9ee8`, assembly `Jellyfin.Plugin.JellyChatCalls`, targeting the Jellyfin `12.0.0.0` ABI) with an injected React frontend for Jellyfin Web.

## Repo Layout

- `Jellyfin.Plugin.JellyChat/`: .NET plugin project, API controllers, plugin configuration, embedded web assets, and Jellyfin Web injection middleware.
- `Jellyfin.Plugin.JellyChat/Api/`: `/JellyChat/Sync`, `/JellyChat/Events`, `/JellyChat/Room`, `/JellyChat/Config`, `/JellyChat/Assets/*`, and `/JellyChat/Calls*` APIs.
- `Jellyfin.Plugin.JellyChat/Infrastructure/`: in-memory room and call stores, authoritative SyncPlay resolution, STUN/TURN options and HMAC credential issuer, asset provider, and web injection startup/middleware.
- `Jellyfin.Plugin.JellyChat.Tests/`: room lifecycle, ownership, password, access-control, call state, and ICE/TURN options tests.
- `Jellyfin.Plugin.JellyChat/Web/`: generated `jellychat.css` and `jellychat.js` served by the plugin.
- `web-src/`: React/Vite/TypeScript source for the injected Jellyfin Web client.
- `scripts/deploy-dev.sh`: debug publish and copy into a throwaway Jellyfin plugin folder.
- `scripts/release-notes.mjs`: release notes built from merged PR titles.
- `scripts/screenshots.mjs`: hand-run screenshots against a throwaway Jellyfin.
- `docs/`: project documentation for calling/TURN, development, release, and troubleshooting.
- `examples/coturn/`: generic reference Coturn templates for Linux, Docker Compose, and Kubernetes (not live-deployment-tested).

## Frontend Build

Install frontend dependencies once:

```bash
cd web-src
npm ci
```

Build the injected frontend:

```bash
npm run build
```

The build writes stable asset names into the plugin project:

```text
Jellyfin.Plugin.JellyChat/Web/jellychat.css
Jellyfin.Plugin.JellyChat/Web/jellychat.js
```

`dotnet publish` runs `npm run build` when `web-src/node_modules` exists. It does not install frontend dependencies, so run `npm ci` separately.

## .NET Publish

From the repository root:

```bash
dotnet publish Jellyfin.Plugin.JellyChat/Jellyfin.Plugin.JellyChat.csproj -c Release
```

Publish output is written to:

```text
Jellyfin.Plugin.JellyChat/bin/Release/net10.0/publish/
```

For debug builds:

```bash
dotnet publish Jellyfin.Plugin.JellyChat.sln -c Debug
```

## Disposable Dev Deploy & Tooling

Deploy only to a throwaway Jellyfin instance with test users and synthetic test media (for example `jellyfin/jellyfin:12.4` in an isolated Docker network). Ensure any original `itsmeares/jellychat` installation is removed first; coexistence is unsupported.

```bash
PLUGIN_DIR="/path/to/throwaway-jellyfin/config/plugins/JellyChatCalls" ./scripts/deploy-dev.sh
```

or point at the Jellyfin data folder:

```bash
JELLYFIN_DATA_DIR="/path/to/throwaway-jellyfin/config" ./scripts/deploy-dev.sh
```

The script publishes Debug output to `out/debug/` and copies it into the target plugin folder. It uses `dotnet` when installed, and otherwise builds the web assets with npm and publishes in the `mcr.microsoft.com/dotnet/sdk:10.0` container with `-p:SkipWebBuild=true`.

- **Disposable Caddy & optional Coturn:** For local WebRTC testing that needs HTTPS (`getUserMedia` secure context) or relay verification, run a temporary Caddy HTTPS proxy and/or an optional Coturn container strictly as disposable dev tooling on an isolated test network. Do not treat them as required product infrastructure.
- Restart the throwaway Jellyfin container after each deploy and remove all temporary containers, volumes, and secrets when finished.

## Useful Debug Commands

Build and test checks:

```bash
cd web-src
npm test
npm run build
cd ..
node --test scripts/release-notes.test.mjs
dotnet test Jellyfin.Plugin.JellyChat.sln -c Release
git diff --check
```

If `dotnet` is not installed locally, run tests in the .NET 10 SDK container after building web assets:

```bash
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD:/src" -w /src \
  mcr.microsoft.com/dotnet/sdk:10.0 dotnet test Jellyfin.Plugin.JellyChat.sln -c Release -p:SkipWebBuild=true
```

Browser console checks:

```js
JellyChat.debug()
```

Useful asset and API checks from an authenticated Jellyfin browser session:

```text
/JellyChat/Assets/jellychat.css
/JellyChat/Assets/jellychat.js
/JellyChat/Config
/JellyChat/Sync
/JellyChat/Room
/JellyChat/Events
/JellyChat/Calls
```

If Jellyfin runs under a base path, include that base path, for example `/jellyfin/JellyChat/Assets/jellychat.js`.

## Frontend Assets, Chat, and Call APIs

The plugin injects same-origin external asset tags into Jellyfin Web (no File Transformation plugin required) and serves the built files from:

```text
GET /JellyChat/Assets/jellychat.css
GET /JellyChat/Assets/jellychat.js
```

Room activity uses:

```text
GET  /JellyChat/Sync
GET  /JellyChat/Events
POST /JellyChat/Events
```

Room metadata and password actions use:

```text
GET    /JellyChat/Room
POST   /JellyChat/Room/Unlock
PUT    /JellyChat/Room/Password
DELETE /JellyChat/Room/Password
```

When `CallsEnabled` (or `JELLYCHAT_CALLS_ENABLED=true`) is active, two-person call signaling and short-lived ICE/TURN credential issuance use:

```text
GET  /JellyChat/Calls
POST /JellyChat/Calls
GET  /JellyChat/Calls/{callId}/Ice
```

Room ownership, password hashes, session access grants, join order, chat history, typing state, and active call state/signaling stay in memory. API responses never return room passwords, password hashes, or the server-side `TurnSecretFile` value.

Jellyfin SyncPlay still owns playback synchronization. JellyChat Calls only uses SyncPlay room/session data to decide which chat room and peer sessions the current client belongs to.
