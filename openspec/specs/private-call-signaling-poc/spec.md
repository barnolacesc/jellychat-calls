# private-call-signaling-poc Specification

## Purpose

Establish a two-person audio and video call inside Jellyfin Web with private, session-bound signaling, explicit media consent, and verified direct and relayed browser media paths.

## Requirements

### Requirement: A private invitation authorizes only the accepted sessions

The system SHALL bind a call to two verified Jellyfin sessions belonging to eligible participants in the same SyncPlay group.

#### Scenario: Authorized recipient accepts an invite

- **WHEN** the eligible recipient explicitly accepts a valid invitation while both participants remain eligible
- **THEN** private, expiring SDP and ICE messages can flow between only those two sessions
- **AND** ordinary JellyChat event history contains no call signaling

#### Scenario: A session loses authorization

- **WHEN** a participant leaves, is revoked, or uses an expired or stale call generation
- **THEN** the server denies delivery and signaling and expires the affected call authorization

### Requirement: Browser media can use direct ICE or an authenticated relay

The system SHALL use native browser WebRTC with explicit capture consent and support self-hosted Coturn over UDP and TLS in the lab. The server SHALL issue short-lived TURN credentials only to accepted endpoints with current authorization.

#### Scenario: Test direct and forced relay connections

- **WHEN** two accepted browsers run the direct path and then run with relay policy enabled
- **THEN** selected-pair statistics show the intended transport and bidirectional call media bytes in each case

#### Scenario: A caller hangs up while watching

- **WHEN** an accepted participant ends a call
- **THEN** peer and capture resources are released
- **AND** Jellyfin movie playback and SyncPlay membership continue
