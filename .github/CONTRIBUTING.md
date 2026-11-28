# Contributing

Contributions to **JellyChat Calls** are welcome. Opening a pull request does not create an obligation to merge it. All participation is covered by the project [`CODE_OF_CONDUCT.md`](../CODE_OF_CONDUCT.md).

## Read this first

- Use issues for bugs and feature ideas. Open an issue before starting a large change.
- Keep pull requests small enough to understand in one sitting.
- Do not mix unrelated changes together.

## What fits

- focused bug, reliability, accessibility, or security fixes
- improvements to SyncPlay chat or opt-in two-person WebRTC calling over JellyChat's plugin-owned signaling
- support for more Jellyfin Web browsers and screen sizes
- tests for real regressions

## What probably does not fit

Please discuss these before opening a pull request:

- features that require an extra signaling/chat server, port, or database inside Jellyfin (Coturn TURN remains strictly optional and external)
- storing chat history, room passwords, or call signaling on disk
- broad rewrites or drive-by refactors
- a large bundle of changes that is difficult to review

## Opening a pull request

The PR title becomes its line in the release notes, so write it for people running JellyChat Calls. Start it with `feat`, `fix`, `perf`, `docs`, or `chore`, and an optional area, for example `fix(calls): handle ICE restart on reconnect`. [`docs/release.md`](../docs/release.md#release-notes) lists how titles are grouped.

Explain what changed and why. Name the Jellyfin version and browsers/clients you tested on (and state what was not tested, such as physical Safari or physical two-home WAN setups if applicable). For UI changes, include screenshots from a clean disposable test run only—never include private server details, credentials, or private QA screenshots.

## AI-assisted contributions

AI tools are allowed here. They do not change the contribution standard: understand the important parts of your change, verify the behavior, and be able to explain it when someone asks.

Do not have an agent open a pull request, write public replies, or answer maintainer questions without checking the content yourself.

## Development setup

[`docs/development.md`](../docs/development.md) covers the single-repo layout, builds, and deploying to a throwaway test Jellyfin. Before opening a pull request, run:

```bash
cd web-src
npm ci
npm test
npm run build
cd ..
node --test scripts/release-notes.test.mjs
dotnet test Jellyfin.Plugin.JellyChat.sln -c Release
```

Commit the rebuilt `Jellyfin.Plugin.JellyChat/Web/jellychat.js` and `jellychat.css` whenever `web-src/` changes. CI fails when they do not match the source.

Test against a throwaway Jellyfin with test users and test media, never a server people use.

## Issues and security

- Use the GitHub issue forms for bug reports and feature requests.
- Do not open public issues for security problems. Follow [`SECURITY.md`](./SECURITY.md) (approved GitHub Private Vulnerability Reporting is pending manual setup).
