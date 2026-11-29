# Tasks for Private Watch Parties

## 1. Architecture review

- [x] Trace Jellyfin 12.0 and 12.4 native admission and playback and identify the scope of the existing JellyChat lock.
- [x] Document supported options, proposed UX, security boundaries, acceptance scenarios, and rollback.
- [ ] Obtain architecture review and explicit approval for either a Jellyfin Core approach or a separate Web playback coordinator.

## 2. Future implementation after approval

- [ ] Confirm the supported server and client capability contract, and review every entry point and notification path that can admit, affect, or expose room state.
- [ ] Implement server-owned access modes and management, bounded password checks, revocation and safe ownership transfer.
- [ ] Implement room and invitation UX with an explicit distinction between native public rooms, chat locks and private watch parties.
- [ ] In an isolated lab, verify direct Jellyfin API, alternate clients, concurrent actions, revocation, session binding and rate limiting. Assert actual membership, delivered events, and playback state in addition to response codes.
- [ ] Verify public room compatibility, authorized synchronization with calls on and off, separate Jellyfin library permissions, and fail-closed rollback. Document supported client/server versions.
