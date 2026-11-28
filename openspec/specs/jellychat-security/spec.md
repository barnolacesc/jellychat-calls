# jellychat-security Specification

## Purpose

Protect JellyChat room state by binding each room request to its authenticated Jellyfin device session, rechecking current membership, bounding request work, and keeping sensitive request data out of diagnostics.

## Requirements

### Requirement: Room requests bind to a verified live device session

The system SHALL authorize a JellyChat room operation only when the verified Jellyfin credential can be matched to a canonical device and an unambiguous live session for that user.

#### Scenario: Device metadata conflicts with the verified credential

- **WHEN** a request claims a session or device that is inconsistent with its verified credential
- **THEN** the system denies the request without exposing another session or its room data

#### Scenario: Device authorization has expired

- **WHEN** a formerly valid credential or session is revoked or inactive
- **THEN** the system denies new requests and withholds any pending protected response

### Requirement: Room authorization fails closed

The system SHALL revalidate authoritative session membership and the current room access policy before accepting mutations or returning protected data.

#### Scenario: Membership lookup fails

- **WHEN** the server cannot determine the caller's current membership
- **THEN** the system returns a safe failure and exposes no protected room events

#### Scenario: Viewer leaves during a poll

- **WHEN** a viewer leaves or changes membership while a protected response is pending
- **THEN** the system withholds the previous room's data and invalidates the departed membership's unlock

### Requirement: Room resource usage and diagnostics are bounded

The system SHALL impose bounded requests, per-account work, and session polling. Logs and error bodies SHALL omit credentials, passwords and sensitive payloads.

#### Scenario: Resource limit is reached

- **WHEN** repeated writes, unlocks or concurrent polls exceed their budget
- **THEN** the system rejects excess work before unbounded queuing or hashing
- **AND** the response exposes a safe retry signal without sensitive data

#### Scenario: A normally paced session uses JellyChat

- **WHEN** an authorized viewer sends chat, typing updates, or reactions and polls normally
- **THEN** existing JellyChat behavior continues within the configured budgets
