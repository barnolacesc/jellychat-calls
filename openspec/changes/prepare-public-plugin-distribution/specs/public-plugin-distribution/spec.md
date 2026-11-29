# public-plugin-distribution Specification

## Purpose

Define the mandatory privacy, identity, licensing, build/CI, local HTTPS catalog, and physical-pilot release gates required before `jellychat-video` (`Jellyfin.Plugin.JellyChatCalls.dll`) may be publicly distributed, while preserving the canonical session security behavior in `openspec/specs/jellychat-security/spec.md`.

## ADDED Requirements

### Requirement: Self-contained read-only lab and archive hygiene

The build and QA lab SHALL operate from the single repository root mounted read-only, exclude all local lab state and secret material from build archives and Git tracking, and enforce loopback-only host port bindings in an explicit disposable Compose context.

#### Scenario: Disposable lab runs in an isolated Compose context

- **WHEN** the lab is started or checked with an explicit `COMPOSE_PROJECT_NAME` and `JELLYCHAT_LAB_STATE`
- **THEN** all published host ports bind strictly to `127.0.0.1`
- **AND** all bind mounts stay within the repository root or configured disposable state directory
- **AND** build archives exclude `.local/`, `.env`, TLS private keys, TURN secrets, and generated QA outputs

### Requirement: Private identity and metadata review gate

Before any artifact is marked ready for public distribution, all manifests, plugin identity fields, documentation, tests, and specs SHALL be reviewed to ensure private outer-repo paths, private labels, personal identifiers, and upstream identity collisions are eliminated.

#### Scenario: Isolated plugin identity avoids upstream collision

- **WHEN** the plugin is built and packaged for distribution
- **THEN** it produces `Jellyfin.Plugin.JellyChatCalls.dll` with its own isolated plugin name, GUID, and catalog metadata distinct from upstream `JellyChat`
- **AND** tracked specs, scripts, and test fixtures contain only synthetic identifiers and loopback endpoints

### Requirement: Source, licensing, and SBOM compliance gate

Public distribution artifacts SHALL preserve GPL-3.0 licensing, required modified-work notices, upstream attribution, reproducible Corresponding Source builds, and machine-readable SBOM generation across Node and .NET dependencies.

#### Scenario: Private helper package manifests support SBOM generation

- **WHEN** `npm sbom` runs against frontend and browser QA helper manifests
- **THEN** private helper manifests and lockfiles declare `"version": "0.0.0"` so SBOM export completes without manifest validation errors
- **AND** generated frontend assets match the checked-in source build reproducibly

### Requirement: CI, runtime ABI, and browser QA gate

The repository CI and throwaway lab SHALL validate unit tests, asset reproducibility, older Jellyfin `12.0.0` runtime ABI compatibility, loopback STUN/TURN allocation, security regressions, and cross-browser WebRTC/UI scenarios without degrading chat-only mode.

#### Scenario: Older runtime ABI and disabled calling remain intact

- **WHEN** the built `Jellyfin.Plugin.JellyChatCalls.dll` is loaded in a disposable `jellyfin/jellyfin:12.0` container and tested with calling disabled
- **THEN** plugin injection, authentication, SyncPlay room security, and chat delivery pass
- **AND** no camera, microphone, or calling endpoints are exposed when `CallsEnabled` is false

### Requirement: Native HTTPS catalog install, upgrade, and rollback gate

A local HTTPS plugin repository server in a throwaway lab SHALL verify native Jellyfin catalog installation, version upgrade with settings preservation, and clean rollback before any public release manifest is published.

#### Scenario: Local HTTPS catalog lifecycle completes cleanly

- **WHEN** a disposable Jellyfin instance adds the local HTTPS catalog URL trusted via the isolated lab CA
- **THEN** Jellyfin installs `Jellyfin.Plugin.JellyChatCalls.dll` matching the manifest checksum and `targetAbi`
- **AND** upgrading to a newer test package preserves plugin configuration
- **AND** rolling back restores the prior working version or removes the plugin cleanly

### Requirement: Missing physical pilot and no-publish release hold

The distribution pipeline SHALL NOT publish public releases, push release tags, or contact upstream automatically, and SHALL explicitly block public release until a two-network physical-device pilot is completed and recorded as evidence (or explicitly waived by maintainer sign-off).

#### Scenario: Public publish is gated on missing physical pilot

- **WHEN** all single-host Docker, ABI, catalog, and Playwright checks pass
- **THEN** the verification record marks single-host lab evidence complete and records `physical-pilot: missing`
- **AND** stable distribution remains held until physical two-network pilot evidence is attached
- **AND** the maintainer MAY approve a specifically identified experimental prerelease before the physical pilot, provided it documents the missing pilot, physical Safari TURN TLS status, runtime image risks, and recommendation against production use


### Requirement: Immutable releases and exact source provenance

The GitHub workflow SHALL require manual approval and repository immutability before publishing. It SHALL verify that the Git tag resolves to the packaged commit, refuse existing releases, and verify the uploaded digests before the draft is made public. Catalog metadata SHALL be proposed only after GitHub confirms the release is immutable.

#### Scenario: Unexpected release state blocks publication

- **WHEN** the release already exists, its tag resolves to a different commit, or an uploaded digest disagrees with the verified build
- **THEN** release publication stops without overwriting release assets
- **AND** the existing catalog is unaffected

#### Scenario: Release Please proposes a preview version

- **WHEN** Release Please proposes a newer prerelease SemVer in both version sources
- **THEN** packaging derives and verifies the distinct four-part plugin version
- **AND** a separately approved release uses the preview channel and leaves the latest stable release unchanged

### Requirement: Verify release digests across jobs

Before requesting approval to publish, the release workflow SHALL verify the downloaded artifacts using the ZIP and corresponding-source SHA-256 outputs from the guarded build. Missing, malformed, or mismatched digests SHALL block publication.

#### Scenario: Build output is absent

- **WHEN** the guarded build fails to provide either required digest
- **THEN** the workflow fails before requesting approval to publish and cannot update the public preview catalog
