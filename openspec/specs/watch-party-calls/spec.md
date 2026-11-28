# Watch Party Calls

## Purpose

Target product contract for the two-person JellyChat video calling initiative. This describes planned behavior.

## Requirements

### Requirement: Synchronized movie playback

The system SHALL use the participant's Jellyfin account and native SyncPlay membership, playback controls, buffering, synchronization, and device-specific streaming.

#### Scenario: Either authorized viewer controls the movie

- **WHEN** two viewers join the same SyncPlay room and one pauses, resumes, or seeks
- **THEN** both Jellyfin players follow native SyncPlay playback state
- **AND** each viewer streams the title directly from Jellyfin with their own access and playback settings

### Requirement: Private invitations and media consent

The system SHALL require recipient-scoped invitation acceptance and explicit consent for webcam or microphone capture.

#### Scenario: Invite a participant

- **WHEN** an eligible session invites another Jellyfin user and one eligible recipient session accepts
- **THEN** only the accepted call sessions can exchange signaling messages
- **AND** cameras and microphones remain off until each viewer opts in

### Requirement: Independent call and playback

The system SHALL use browser-native WebRTC to carry camera and mic media, with self-hosted Coturn available for relay fallback.

#### Scenario: Hang up during playback

- **WHEN** a participant leaves the call
- **THEN** local capture stops and peer media resources are released
- **AND** movie playback and SyncPlay membership continue

### Requirement: Integrated and optional Web UX

The system SHALL offer opt-in calling in desktop and mobile Jellyfin Web with a responsive video layout, camera and microphone control, and independent call volume where supported.

#### Scenario: Video calling is disabled

- **WHEN** the server operator leaves calling disabled
- **THEN** existing JellyChat and SyncPlay behavior requires no TURN service or call permission

### Requirement: Call recovery

The system SHALL recover or clearly report media and signaling failures while revalidating authorization after reconnect.

#### Scenario: Viewer switches networks mid-call

- **WHEN** browser ICE connectivity fails during a network switch
- **THEN** the call attempts to reconnect without changing Jellyfin playback state
- **AND** signals from stale negotiation generations cannot change the current connection
