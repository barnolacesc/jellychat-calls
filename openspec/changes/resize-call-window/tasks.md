# Call window implementation and verification

- [x] Add an anchored resize grip, keyboard shortcuts, size controls and a browser-local width preference.
- [x] Constrain the expanded window to available space and keep the media elements mounted across size changes.
- [x] Scope the black document background to fullscreen playback with a call.
- [x] Add regression coverage for gestures, keyboard operation, cancellation, placement, media continuity and the idle fullscreen state.
- [x] Match the generated assets to the plugin served by the disposable Jellyfin 12.4 lab. Chromium and Firefox used direct connections. WebKit on macOS used synthetic media and a local Coturn relay.
- [x] Enlarge the call from 320 to 480 pixels after the fullscreen controls fade. All three kept the player in fullscreen during the drag and preserved the width on exit.
- [x] Verify portrait resizing against the space above active subtitles. Firefox reached 288px and Chromium reached 312px from a 232px window. Neither covered the captions.
- [x] Verify WebKit background restoration when leaving playback while still fullscreen. On macOS, the document recovered its original color with the call expanded or collapsed.
- [x] Recheck the panel in an iPad 26.2 simulator with test media and no touch interception. WKWebView accepted four drags in fullscreen (320 → 480 → 384 → 480 → 320 px), then the larger and reset buttons.
- [x] Compare the same test video in simulated iPad Safari with and without the panel. Both filled the 1180 × 820 viewport ten seconds into fullscreen. The panel resized from 320 to 480 px without interrupting playback.
- [ ] Recheck the reported white strip on the affected iPad in Chrome after the controls fade. The lab did not reproduce it.

## Rollback

Revert the web source and its generated assets together, rebuild the plugin and reload Jellyfin Web. Previous clients ignore the optional `jellychat.call.width.v1` browser preference. No server migration is needed.
