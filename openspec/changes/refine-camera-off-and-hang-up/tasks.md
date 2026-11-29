# Tasks for Alpha 2 Call Controls

- [x] Reproduce the stale remote video surface in disposable Chromium and Firefox sessions.
- [x] Render camera-off avatars and a recognizable, accessible hang-up control.
- [x] Limit camera-state updates to the active peer and clear the channel and state when the call ends.
- [x] Verify the frontend and .NET suites and generated assets.
- [x] Verify camera-off avatars, decoded frames after re-enable, keyboard hang-up, capture cleanup, and continued SyncPlay in Chromium, Firefox, and Linux WebKit.
- [x] Build a local alpha.2 candidate, verify the ZIP and source checksums, and confirm Jellyfin 12.4 loads the package.
- [ ] Review the alpha.3 successor through the protected GitHub workflow and run the two-home pilot. The alpha.2 tag remains at the original commit and has no release. Physical Safari TURN TLS remains pending. Roll back by reinstalling the last approved alpha and refreshing both viewers' tabs after the Jellyfin restart.
