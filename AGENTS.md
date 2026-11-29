# JellyChat Calls

JellyChat Calls is a Jellyfin 12 plugin (distinct plugin GUID `8cad27a9-36a6-4fa4-82a9-95a77ecf9ee8`, assembly `Jellyfin.Plugin.JellyChatCalls`) that adds opt-in two-person WebRTC video calls and room chat to SyncPlay watch parties. A .NET plugin keeps each room's events and call signaling in memory and adds a React client to Jellyfin Web. The SyncPlay group is the room.

## What JellyChat Calls does not compromise on

1. **No extra services required.** Chat and call signaling run inside Jellyfin with no extra server, port, database, WebSocket server, reverse proxy, or Kubernetes cluster required. Optional Coturn TURN is strictly an external relay option.
2. **Nothing on disk.** Chat (last 200 events per room), room passwords, and call state/signaling live in memory only. Settings live in plugin configuration and Jellyfin display preferences.
3. **Feels like Jellyfin.** It reuses Jellyfin's own controls and styles where they exist and never fights playback controls.
4. **Opt-in calling & fail-closed relay.** `CallsEnabled` defaults to `false` (chat-only behavior is unchanged when off). `TurnRelayOnly` fails closed when valid `TurnUrls` and a readable `TurnSecretFile` are missing.

## Plugin identity & routes

- **Plugin name:** `JellyChat Calls`
- **Plugin GUID:** `8cad27a9-36a6-4fa4-82a9-95a77ecf9ee8`
- **Assembly:** `Jellyfin.Plugin.JellyChatCalls`
- **HTTP routes & web assets:** Keeps the existing `/JellyChat/*` routes (`/JellyChat/Sync`, `/JellyChat/Events`, `/JellyChat/Room`, `/JellyChat/Config`, `/JellyChat/Assets/*`, `/JellyChat/Calls`, `/JellyChat/Calls/{callId}/Ice`) and `jellychat.js` / `jellychat.css` asset names.
- **Upgrade / coexistence:** Original `itsmeares/jellychat` must be uninstalled beforehand. Even though the runtime can suppress duplicate injection, coexistence of both plugins is unsupported and there is no automatic settings or password migration.

## Where code lives (single-repo layout)

- `Jellyfin.Plugin.JellyChat/Api/` holds the HTTP routes: `/JellyChat/Sync` (one long poll for events, room and membership), `/JellyChat/Events`, `/JellyChat/Room`, `/JellyChat/Config`, `/JellyChat/Assets`, and `/JellyChat/Calls`.
- `Jellyfin.Plugin.JellyChat/Infrastructure/` holds the in-memory event and call stores, room access and password state, SyncPlay membership checks, TURN credential issuance (`JellyChatCallOptions`), and the middleware that adds the client to Jellyfin Web.
- `Jellyfin.Plugin.JellyChat/Configuration/` holds the admin page (`configPage.html`) and plugin settings (`CallsEnabled`, `StunUrls`, `TurnRelayOnly`, `TurnUrls`, `TurnSecretFile`, plus theme/behavior settings).
- `Jellyfin.Plugin.JellyChat/Web/` holds the built `jellychat.js` and `jellychat.css`. They are generated, but committed, and CI checks that they match the source.
- `web-src/src/core/` holds client state with no React: API calls, the sync loop, the room store, call client, settings, playback tracking, and the emoji catalog.
- `web-src/src/ui/` holds the React UI (`App.tsx`, `Triggers.tsx`, `Dock.tsx`, `Floating.tsx`, `Panel.tsx`, `CallPanel.tsx`).
- `web-src/src/theme/jellychat.css` holds all client styles. Theme colors are `--jc-*` variables.
- `docs/` has calling/TURN, development, release, and troubleshooting guides.
- `examples/coturn/` has generic, untested Coturn reference templates for Linux, Docker Compose, and Kubernetes.
- `scripts/` holds the dev deploy, release notes, and disposable screenshot scripts.

## Build and test

```bash
cd web-src && npm ci && npm test && npm run build && cd ..
node --test scripts/release-notes.test.mjs
dotnet test Jellyfin.Plugin.JellyChat.sln -c Release
```

Commit the rebuilt files in `Jellyfin.Plugin.JellyChat/Web/` with any change under `web-src/`.

If `dotnet` is not installed, run it in a container after building the web assets and passing `-p:SkipWebBuild=true`:

```bash
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD:/src" -w /src \
  mcr.microsoft.com/dotnet/sdk:10.0 dotnet test Jellyfin.Plugin.JellyChat.sln -c Release -p:SkipWebBuild=true
```

## Disposable dev environment

Test only on a throwaway Jellyfin instance with test users and test media, never on a real server or production infrastructure. Use disposable local tooling only (for example, a temporary Caddy HTTPS proxy for browser `getUserMedia` secure-context testing and an optional disposable Coturn container on an isolated Docker network—neither is product infrastructure):

1. Publish to a throwaway plugin folder: `PLUGIN_DIR=/path/to/demo/plugin ./scripts/deploy-dev.sh`.
2. Run `jellyfin/jellyfin:12.4` on its own isolated Docker network and named volumes, with that folder mounted under `/config/plugins/...`.
3. Finish setup through the API (`POST /Startup/Configuration`, `/Startup/User`, `/Startup/Complete`), create two throwaway test users with `POST /Users/New`, and add a disposable Movies library.
4. Generate a synthetic test video with the ffmpeg in the image: `/usr/lib/jellyfin-ffmpeg/ffmpeg -f lavfi -i testsrc2=...`.
5. Log in as two test users in two browsers, create a SyncPlay group with one, and join with the other.
6. `scripts/screenshots.mjs` drives the same throwaway setup with Playwright.

Restart the container after each deploy. Remove the container, network, volumes, and temporary secrets when done.

## Jellyfin Web quirks

- **Header buttons are MUI.** Jellyfin 12 builds its header buttons as `IconButton` inside `Tooltip`, so themes and custom CSS style them through `MuiIconButton-root` and similar classes. Copy Jellyfin's classes before writing new CSS for anything that sits next to Jellyfin's controls.
- **The player listens on `document`.** Jellyfin's video player changes the volume on any `wheel` event and acts on key presses that reach `document`. JellyChat stops wheel events at its root and key events in its inputs. Anything new that scrolls or takes typing needs the same guard.
- **Jellyfin re-renders the page.** The header and player DOM get replaced on navigation. Find Jellyfin elements again through a `MutationObserver`, like `useHeaderSlot` does, instead of keeping references.
- **The minimum server version.** `Jellyfin.Controller` and `Jellyfin.Model` are pinned to 12.0.0, and `targetAbi` in `build.yaml` is `12.0.0.0`. Raising them drops older 12.x servers, so change both together and only on purpose.

## Pull requests and releases

- Open a pull request for every change to `main`. The owner reviews the exact head, addresses review feedback, checks that all required CI and security jobs passed against the current base, and authorizes the squash merge. GitHub requires zero approving reviews for this single-maintainer repository and requires review threads to be resolved.
- CodeRabbit provides advisory review and Renovate proposes dependency updates through pull requests. Keep protected branch rules, immutable tags, and environment review on the release workflow. A merge and release publication require separate decisions. The owner explicitly approves the protected `calls-release` deployment for a specific version and build commit.
- The PR title becomes its line in the release notes. Use `feat`, `fix`, `perf`, `docs`, or `chore` with an optional area, for example `fix(calls): handle relay-only ICE failure cleanly`. `docs/release.md` has the grouping rules.
- Follow `.github/pull_request_template.md`, `.github/CONTRIBUTING.md`, `.github/SECURITY.md`, and `CODE_OF_CONDUCT.md`. End the PR body with the model and agent tool you used.
- Releases run from the Release workflow on `main`. Never edit versions or `manifest.json` entries by hand.
