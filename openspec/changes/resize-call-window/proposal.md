# Resizable video calls during playback

## Why

The expanded window has a fixed width at each screen size. A viewer can move or collapse it, but cannot enlarge both cameras or make space for the movie without hiding the picture. A viewer on an iPad also reported a white area above the entire player a few seconds after entering fullscreen. In Jellyfin 12.4 with the dock closed, the player is black while the underlying document is transparent.

## Scope

- Resize the active call from the free corner using a pointer, keyboard or the settings controls. Fit the window to the available space and remember the preferred width in the current browser.
- Give the document a black background while an active video call accompanies fullscreen playback. Browser-owned areas remain outside the page.

The change is local to Jellyfin Web. The only new stored value is a width in CSS pixels. Capture consent, peer identity, signaling, STUN, TURN, media tracks, SyncPlay, server configuration and the Jellyfin 12 ABI stay unchanged. Native video fullscreen and native clients remain outside the scope.
