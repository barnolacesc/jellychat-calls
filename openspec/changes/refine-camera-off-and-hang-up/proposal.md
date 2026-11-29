# Proposal for Alpha 2 Call Controls

## Why

Turning off the camera stops local capture, but the recipient can continue to see a frozen or black video surface. In a disposable Jellyfin 12.4 lab, Chromium and Firefox both kept that surface visible more than eight seconds after the local viewer clicked off. The current hang-up glyph also resembles a diagonal slash at the overlay's icon size.

## Scope

- Show a camera-off avatar for the local viewer and for the other participant after an explicit camera-off toggle. Restore the preview and peer feed after explicit re-enable.
- Use a downward handset for the end-call action with a clear accessible name, focus indicator, and a target of at least 40 by 40 CSS pixels in both expanded and collapsed overlays.
- Verify actual media, capture cleanup, and independent movie playback in the disposable browser suite.

The trust boundary stays the accepted two-person call. The camera indicator uses an encrypted WebRTC data channel on the existing peer connection with two accepted values. It cannot request capture, act as an authorization decision, or change playback. Call setup, TURN credential lifetime, server-side signaling scope and revocation, Jellyfin 12 ABI, and media recovery limits stay as before. Older clients can still use media and will fall back to their existing track-based display.

Private SyncPlay membership is deferred in [issue #3](https://github.com/barnolacesc/jellychat-calls/issues/3). This change covers presentation during a call and leaves SyncPlay under Jellyfin's per-user permissions.
