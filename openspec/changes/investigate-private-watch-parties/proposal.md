# Proposal for Private Watch Parties

Tracking issue [#3](https://github.com/barnolacesc/jellychat-calls/issues/3).

## Why

A pilot participant observed that another account with SyncPlay access could join an existing watch party. That is the native public-group behavior. JellyChat's room password governs chat and call controls. People watching together need a way to restrict who can join and affect synchronized playback.

## What changes

- Define public, password-protected, and invite-only watch parties with authenticated owner controls for invitations, removal, access changes, and ownership transfer.
- Make server-side admission and playback authorization release requirements. Verify these boundaries using Jellyfin's direct API and alternative clients as well as Jellyfin Web.
- Recommend upstream Jellyfin support for native private SyncPlay. Keep a separate plugin-owned playback coordinator as a fallback architecture for review.

## Feasibility

Source inspection of [Jellyfin v12.0](https://github.com/jellyfin/jellyfin/blob/6c073e19ddf604b2369c638716164fdab4c952dc/Jellyfin.Api/Controllers/SyncPlayController.cs#L54-L129) and [v12.4](https://github.com/jellyfin/jellyfin/blob/83d0d0e7f76e23e2e085c8ff67d28b772d35967d/Jellyfin.Api/Controllers/SyncPlayController.cs#L54-L129) found no supported per-room admission or moderation hook. Stock Jellyfin decides native SyncPlay membership. A plugin can host its own endpoints and register services, but enforcing native room policy through a global service replacement or request interception would depend on server implementation details. See [the design](design.md) for the source trace and trade-offs.

## Trust boundary and compatibility

Jellyfin remains the identity and media-access authority. The playback coordinator must enforce room membership and roles using authenticated user IDs and server-resolved sessions. Public groups created via existing native clients keep their current behavior. Existing chat locks remain independent and are never promoted to watch-party passwords automatically.

## Scope of this review

This change records the architecture and acceptance criteria. Implementation requires separate approval after the architecture is reviewed. The alpha.2 camera-off and hang-up fixes are tracked separately. Multi-party calling and changes to Jellyfin library permissions are outside this proposal.
