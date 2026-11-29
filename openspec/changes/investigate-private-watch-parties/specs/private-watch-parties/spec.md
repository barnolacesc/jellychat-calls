# Private Watch Party Requirements

## ADDED Requirements

### Requirement: The server enforces each party's access mode

The playback coordinator SHALL authorize membership and party state disclosure using authenticated Jellyfin identity and current server-side session state. It SHALL enforce the same rules for browser, direct API and alternate client access. Public legacy SyncPlay rooms retain their existing access, subject to normal Jellyfin permissions.

#### Scenario: A public group works in a legacy client

- **GIVEN** an eligible user and a legacy public SyncPlay group
- **WHEN** the user discovers and joins the group through an existing client
- **THEN** public listing, admission and playback behave as before

#### Scenario: Knowing a private party identifier grants no access

- **GIVEN** an eligible Jellyfin user without the password or a valid invitation
- **WHEN** the user tries to discover, inspect, join, restore, or control the private party through a raw client or native SyncPlay
- **THEN** the user receives no private party details or state updates and cannot change party playback or membership
- **AND** any party the user is already in remains usable

#### Scenario: An eligible participant is admitted

- **GIVEN** password-protected and invite-only parties and authenticated users with the necessary Jellyfin media access
- **WHEN** a user submits the valid password in a protected request or accepts an active invitation addressed to their Jellyfin account
- **THEN** the server admits only the verified session
- **AND** admitted participants synchronize and can pause, resume, or seek whether calling is enabled or disabled

#### Scenario: An invitation is bound to its intended recipient

- **GIVEN** an active invite addressed to one Jellyfin user and another authenticated user who has seen the invitation reference
- **WHEN** the other user attempts to accept or send a playback request
- **THEN** the server denies admission and control without consuming the intended recipient's invitation

#### Scenario: Media access remains under Jellyfin's authority

- **GIVEN** a valid password or invitation and an account without access to the relevant media
- **WHEN** the account attempts to join or play that media
- **THEN** the room grant does not override Jellyfin's media permissions

### Requirement: The server limits password attempts and protects secrets

The server SHALL bound password work by account, room, and server, verify passwords against a salted verifier held in server memory, and keep passwords, derived values, and sensitive invitation material out of logs, URLs, room data, and telemetry.

#### Scenario: Repeated or concurrent attempts exhaust the budget

- **GIVEN** several sessions on one account and simultaneous incorrect password attempts
- **WHEN** attempts exceed a configured budget
- **THEN** excess work is refused before hashing and a bounded retry interval is returned where appropriate
- **AND** attempts from several accounts cannot bypass room and server budgets
- **AND** synthetic secrets appear in no captured logs, URLs, or client-visible metadata

### Requirement: Owner actions and revocation take effect at the server

The coordinator SHALL enforce owner-only moderation, serialize revocation with admissions and playback commands, and remove authority across all affected sessions. An ownership transfer SHALL require confirmation by the current owner and acceptance by an eligible target with current authorization.

#### Scenario: Revocation races with admission and playback

- **GIVEN** an invited or admitted user with multiple sessions and an outstanding invitation, reconnect attempt, long poll, or playback command
- **WHEN** the owner revokes the invite, removes the user, or changes the room policy so the user loses access
- **THEN** no admission or playback mutation may commit under the former grant after revocation commits
- **AND** the user receives no further protected updates, chat, or signaling and cannot request new TURN credentials
- **AND** a removed user cannot regain access using an old invite or password through another session

#### Scenario: Password rotation and moderation require current owner authority

- **GIVEN** a managed party, an owner, and a non-owner member
- **WHEN** the non-owner attempts to change the access mode or password, revoke an invite, remove a participant, or initiate an ownership transfer
- **THEN** the server denies those actions without changing the room
- **AND** after a successful owner password rotation, pending verifications and grants based on the old password cannot authorize admission

#### Scenario: Ownership is transferred or safely released

- **GIVEN** a managed private party and another current authorized participant
- **WHEN** the owner requests transfer and that participant accepts
- **THEN** exactly one owner can perform subsequent moderation and only the confirmed recipient has that role
- **AND** an expired session, revoked participant, or stale transfer cannot claim ownership
- **AND** the party closes without becoming public if the owner disappears, the grace period expires, and no transfer was completed

### Requirement: Private watch party access is offered only with supported enforcement

The plugin SHALL expose private playback modes only with a supported server-side playback authority. Disabling or rolling back that authority SHALL close managed parties without exposing them as public.

#### Scenario: A server lacks the required capability

- **GIVEN** a stock Jellyfin installation without the reviewed enforcement capability
- **WHEN** an owner creates or manages a native room
- **THEN** its available watch-party access mode is public
- **AND** the separate JellyChat chat lock continues to work with its documented scope

#### Scenario: A private-authority deployment is rolled back

- **GIVEN** active private rooms and existing public rooms
- **WHEN** an administrator disables or rolls back the private authority
- **THEN** private rooms and grants are closed, no private room is exposed as public, and public rooms retain their existing semantics
