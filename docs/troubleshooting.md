# Troubleshooting

Open the browser developer console in the Jellyfin Web client when checking JellyChat Calls state.

## Quick check

```js
JellyChat.debug()
```

The snapshot shows whether you are signed in, which SyncPlay group JellyChat sees, the last event number it received, and the settings it resolved (including `serverConfig.callsEnabled`). It contains no tokens, no room password data, and no TURN secret.

## Upgrading, coexistence, or rollback with original JellyChat

- **Uninstall original `itsmeares/jellychat` beforehand:** Although JellyChat Calls has a distinct plugin GUID (`8cad27a9-36a6-4fa4-82a9-95a77ecf9ee8`) and assembly (`Jellyfin.Plugin.JellyChatCalls`), both plugins share the `/JellyChat/*` HTTP routes and `/JellyChat/Assets/*` filenames (`jellychat.js`, `jellychat.css`). While the runtime can suppress duplicate frontend injection, **coexistence of both plugins is unsupported**.
- **Back up both configs:** There is **no automatic migration** of plugin settings or room passwords. Back up both plugin XML configurations (and Custom CSS) before switching or rolling back.
- **Restart Jellyfin** after uninstalling the original plugin and again after installing or rolling back JellyChat Calls, then reload the browser page.

## Chat button missing

- Restart Jellyfin after installing or updating the plugin.
- Confirm JellyChat Calls is installed and enabled in the Jellyfin plugin dashboard (and original JellyChat is uninstalled).
- Open `/JellyChat/Assets/jellychat.js` and `/JellyChat/Assets/jellychat.css` in the same browser session and confirm both load. If Jellyfin uses a base path, include it, such as `/jellyfin/JellyChat/Assets/jellychat.js`.
- Join a SyncPlay group. The header button only shows while you are in a group.
- Check `JellyChat.debug().room.inGroup`. If it is `false` while you are in a group, check the Jellyfin server log for SyncPlay errors.

If the header button is hidden but you are in a group, press `C` or open the player and use the JellyChat button there.

## Video calls not showing or failing to connect

- **Calls are off by default:** Check `JellyChat.debug().serverConfig.callsEnabled`. An admin must turn on **Enable two-person video calls** (`CallsEnabled` or `JELLYCHAT_CALLS_ENABLED=true`). When off, chat-only mode remains unchanged.
- **Room locked:** If the room has a password, unlock it first before starting or accepting a call.
- **Browser blocks camera/microphone:** Browsers require a secure context (`https://`, or `http://localhost` / `127.0.0.1`). Accessing Jellyfin over plain `http://` on a LAN IP blocks `getUserMedia`.
- **No peer appears in the call tray:** Both users must be signed in on separate accounts in the same SyncPlay group and actively polling.
- **Relay-only fails closed (`TurnRelayOnly = true`):** When relay-only mode is enabled, calls refuse to connect if `TurnUrls` has no valid `turn:`/`turns:` endpoint or `TurnSecretFile` is missing, unreadable, or shorter than 32 characters. Verify both settings and file permissions on the Jellyfin server.
- **Call connects on LAN but fails across networks / fails with TURN:**
  - If using `StunUrls`, check that the configured `stun:` / `stuns:` endpoint is reachable (note `StunUrls` is ignored when `TurnRelayOnly` is enabled).
  - Verify `TurnUrls` uses valid `turn:` or `turns:` endpoints (up to 4) and `TurnSecretFile` matches Coturn's `static-auth-secret`.
  - Check that `3478/udp`, `3478/tcp`, `5349/tcp` (if using `turns:`), and the Coturn `min-port`-`max-port` UDP relay range are open and forwarded to Coturn.
  - For `turns:`, confirm the certificate is issued by a trusted CA and matches the hostname in `TurnUrls`.
  - Check that host/cluster firewall rules match your true topology without blocking valid WAN relay traffic.
- **Platform caveats:** Chromium, Firefox, and Linux WebKit have been lab-tested; physical macOS/iOS Safari and physical two-home WAN setups are not yet verified. On WebKit/iOS, native fullscreen video hides HTML overlays and browser volume sliders may be read-only.

## A white strip appears above the player on iPad

If the call and Jellyfin controls remain visible, check where the top of the player sits after the controls fade. A strip above the entire player, including the call window, may be space the browser reserves outside the page.

In source builds after alpha.3, the page behind the player turns black during a call in document fullscreen. This covers transparent parts of the web page. The plugin cannot paint the browser's own controls or any area outside the web view.

Try leaving fullscreen and entering it again. If the strip returns, compare the same playback in Safari and Chrome with the chat panel closed. Check again after ten seconds. Record the browser and iPadOS versions and whether the strip also appears without a call. Keep personal video, movie frames and server details private.

## Messages not appearing on another device

- Both clients must be signed in and joined to the same SyncPlay group.
- Reload the page after a plugin update. An old page keeps running the old script.
- Compare `JellyChat.debug().room.groupId` on both devices. They must match.

## Room locked

A room password does not block SyncPlay or playback. If the lock screen stays after you submit the password:

- Confirm the password with the room owner.
- Unlock each device separately, even on the same account.
- Ask the owner to change or remove the password.

Leaving and rejoining the group revokes that session's access. When the last participant leaves, the room and its password are discarded.

## Settings do not save

User settings are stored in your Jellyfin user's display preferences under the `jellychat` client. If a change does not stick, check that your user can reach `/DisplayPreferences/jellychat` and that the browser can store `localStorage` (the settings keep a local copy). The server owner may also have turned off **Let users change their look**, which locks theme, layout, message side, and style.

## Reverse proxy or base path

A reverse proxy is **not required**. If you use one (or a disposable Caddy proxy during local dev testing), keep the Jellyfin base path and check these requests in the browser network tab:

- `/JellyChat/Assets/jellychat.js` and `/JellyChat/Assets/jellychat.css`
- `/JellyChat/Sync` (a long poll that normally stays open for up to 25 seconds; raise proxy read timeouts above 30 seconds).
- `/JellyChat/Calls` (when calls are enabled; short-lived poll up to 3 seconds during active calls).

## Sharing debug details

For bug reports, include the output of `JellyChat.debug()`, your Jellyfin version, browser/OS, and anonymized network topology (direct LAN vs. STUN vs. TURN/relay-only). **Do not share tokens, cookies, TURN secrets, or private server URLs.**
