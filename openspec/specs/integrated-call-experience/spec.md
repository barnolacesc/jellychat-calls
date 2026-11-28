# integrated-call-experience Specification

## Purpose

Defines optional, consent-gated two-person video calls integrated alongside Jellyfin Web SyncPlay playback, with independent call controls, bounded authorized recovery, and administrator enablement.

## Requirements

### Requirement: Calls integrate with the JellyChat playback experience

The system SHALL expose responsive, accessible invitation and calling controls within Jellyfin Web while preserving playback and explicitly gated capture.

#### Scenario: Viewer uses a call overlay during playback

- **WHEN** a viewer accepts a call and consents to media during synchronized playback
- **THEN** the viewer can control call camera, microphone, and audio independently of the movie where the browser permits
- **AND** ending the call releases capture and preserves movie playback

### Requirement: Call recovery is bounded and authorized

The system SHALL use fresh membership checks, signaling generations, and renewable short-lived relay credentials for supported reconnection.

#### Scenario: A connection changes networks

- **WHEN** a verified participant loses connectivity within the recovery window
- **THEN** the call attempts ICE recovery with fresh authorization
- **AND** old signals and revoked participants cannot rejoin the new generation

### Requirement: Operators control optional calling

The system SHALL offer administrator-controlled enablement with separately optional TURN configuration and protected credentials.

#### Scenario: Calling is disabled

- **WHEN** the operator leaves calling disabled
- **THEN** JellyChat and SyncPlay remain available without capture prompts or call signaling
