# JellyChat Calls & TURN Guide

JellyChat Calls adds opt-in two-person WebRTC video calling to SyncPlay rooms. It requires **no extra signaling server, no database, no reverse proxy, and no Kubernetes cluster** for chat or call signaling.

When you turn off your camera during a call, both viewers see a camera-off avatar while the microphone and movie continue independently. Turn the camera back on to resume video. The red handset labeled **End call** works in the expanded and collapsed overlays.

## Call controls during playback

Starting with alpha.4, tap the camera view or move the pointer over it to show the controls. You can also use `Tab` to focus a control. Drag the diagonal grip to [resize both views](../README.md#resize-the-call-window) together.

| Controls visible | After four idle seconds |
| --- | --- |
| ![Both cameras with call controls and the diagonal resize grip](../assets/calls-controls-lab.png) | ![The two camera views remain at the same width when the controls hide](../assets/calls-idle-lab.png) |

These captures show the same call in a disposable Jellyfin 12.4 session with Chromium test cameras. The controls stay visible while you move or resize the window, adjust settings or use keyboard focus.

## Status & verification scope

- **Implemented admin controls:**
  - `CallsEnabled` (**off by default**, `false`) — when disabled, chat-only behavior is unchanged.
  - `StunUrls` — optional STUN server endpoints for NAT traversal when direct/reflexive ICE is permitted.
  - `TurnRelayOnly` — forces `iceTransportPolicy: "relay"` and **fails closed** when valid `TurnUrls` and a readable `TurnSecretFile` are not configured.
  - `TurnUrls` + `TurnSecretFile` — optional server-side Coturn TURN relay URLs and mounted static-auth-secret file.
- **Verification scope:**
  - Lab-tested on Jellyfin `12.0` and `12.4` (targeting `12.0.0.0` ABI) with Chromium, Firefox, and Linux WebKit.
  - Alpha builds are available through the [experimental catalog](../catalog/preview/manifest.json). A two-home pilot of alpha.4 and tests on physical devices with Safari and Chrome for iPad remain pending.
- **Dev tooling vs. product requirements:** Disposable Caddy (for local HTTPS `getUserMedia` testing) and optional Coturn containers are local dev tooling only, not required infrastructure.

## Admin configuration

Open **Dashboard -> Plugins -> JellyChat** (Calls tab):

| Setting | Env override | Default | Notes |
| --- | --- | --- | --- |
| Enable two-person video calls (`CallsEnabled`) | `JELLYCHAT_CALLS_ENABLED` | `false` | Controls whether `/JellyChat/Calls` endpoints and UI call triggers are active. Chat-only mode is unchanged when `false`. |
| STUN URLs (`StunUrls`) | `JELLYCHAT_STUN_URLS` | empty | Optional `stun:` / `stuns:` endpoints for NAT traversal. Not used when `TurnRelayOnly` is `true`. |
| Relay-only mode (`TurnRelayOnly`) | `JELLYCHAT_TURN_RELAY_ONLY` | `false` | Forces `iceTransportPolicy: "relay"` to avoid exchanging peer IP candidates. **Fails closed** if valid `TurnUrls` and a readable `TurnSecretFile` are unavailable. |
| Relay URLs (`TurnUrls`) | `JELLYCHAT_TURN_URLS` | empty | Up to 4 comma- or newline-separated `turn:` or `turns:` endpoints (for example `turn:turn.example.com:3478?transport=udp`). |
| Secret file path (`TurnSecretFile`) | `JELLYCHAT_TURN_SECRET_FILE` | empty | Path on the Jellyfin server to a file containing the Coturn static-auth-secret (at least 32 characters). Never sent to browsers. |

Environment variables take precedence over saved plugin settings when set.

### Fail-closed relay-only behavior

When `TurnRelayOnly` is enabled:

- Clients must connect via TURN relay (`iceTransportPolicy: "relay"`).
- Direct host and STUN server-reflexive candidates are suppressed so participants do not expose their home/LAN IP addresses to each other.
- If `TurnUrls` has no valid `turn:`/`turns:` endpoint or `TurnSecretFile` is missing, unreadable, or shorter than 32 characters, call ICE issuance **fails closed** instead of silently falling back to direct/STUN peer-to-peer candidates.

### How TURN credentials are issued

1. A caller invites a SyncPlay peer via `POST /JellyChat/Calls` (`kind: "invite"`).
2. Only after the callee accepts (`kind: "accept"`) can either endpoint fetch `GET /JellyChat/Calls/{callId}/Ice`.
3. Jellyfin reads `TurnSecretFile` on the server, generates a 10-minute Coturn REST HMAC-SHA1 credential scoped to `<expiry>:<callId>:<role>`, and returns it alongside any configured ICE servers to the authenticated participant.
4. Active calls renew credentials automatically before expiry.

## Packet, port, and NAT behavior

- **Signaling path:** Uses the same-origin Jellyfin HTTPS connection (`/JellyChat/Calls`, `/JellyChat/Calls/{callId}/Ice`). No extra signaling port is opened on Jellyfin.
- **Direct / STUN ICE path (`TurnRelayOnly = false`):** When both peers can reach each other directly or via STUN hole-punching, media flows peer-to-peer over UDP using DTLS-SRTP.
- **TURN relay path:** When either peer is behind symmetric NAT, carrier-grade NAT (CGNAT), or a strict firewall—or when `TurnRelayOnly` is enabled—ICE relays media through Coturn:
  - `3478/udp` and `3478/tcp`: STUN/TURN control and UDP/TCP relay signaling (`turn:`).
  - `5349/tcp` (and `5349/udp` if DTLS is enabled): TURN over TLS (`turns:`).
  - Ephemeral UDP relay range (for example `49152-50151/udp` matching `min-port`/`max-port` in `turnserver.conf`): allocated per peer session for relayed media.
- **NAT & hairpinning:** If Coturn itself runs behind NAT, configure `external-ip=<PUBLIC_IPV4>/<LOCAL_IPV4>` in `turnserver.conf` and forward `3478/udp`, `3478/tcp`, `5349/tcp`, and the configured `min-port`-`max-port` UDP range.

## Independent egress restriction with true topology

A TURN server is an arbitrary UDP/TCP relay unless constrained. **Do not rely on Coturn's `denied-peer-ip` rules alone.** Enforce independent firewall or `NetworkPolicy` egress restrictions that match your **true network topology**:

1. **Block private, loopback, link-local, CGNAT, and internal service ranges** as relay targets (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `100.64.0.0/10`, `::1/128`, `fc00::/7`, `fe80::/10`) plus any Jellyfin host, database, or cluster pod/service CIDRs.
2. **Enforce outside Coturn as well:**
   - **Linux host:** `nftables` / `ufw` egress rules on the host interface.
   - **Docker Compose:** Host firewall rules (and avoid placing Coturn on an internal Docker network shared with Jellyfin or private backends).
   - **Kubernetes:** A `NetworkPolicy` blocking RFC1918/cluster/metadata egress while permitting public WAN relay ports and DNS, verified against your CNI plugin.
3. **Verify topology assumptions:** If two peers on the same LAN talk directly (`TurnRelayOnly = false`), direct ICE handles LAN traffic without traversing TURN—do not punch LAN holes into Coturn's egress policy.

## TLS, quota, privacy, and security differences

| Area | Details & trade-offs |
| --- | --- |
| **Browser secure context** | `getUserMedia` (camera/mic) requires `https://` or `http://localhost` / `127.0.0.1`. Plain HTTP over a LAN IP blocks camera and microphone access. |
| **`turn:` vs `turns:`** | WebRTC always encrypts media end-to-end with DTLS-SRTP. `turn:` uses UDP (lowest latency, no head-of-line blocking). `turns:` wraps TURN in TLS over TCP (`5349/tcp`), requires a valid CA-signed certificate matching the `turns:` hostname (self-signed certs fail in browsers), and can penetrate restrictive TCP-only firewalls at the cost of TCP head-of-line delay. |
| **Quotas & abuse limits** | Jellyfin bounds call polling and event rates (`JellyChatRequestBudget`, max 48 concurrent calls in memory). On Coturn, set `user-quota`, `total-quota`, `max-bps`, and `stale-nonce=600` to cap bandwidth and allocation exhaustion. |
| **IP & metadata privacy** | When `TurnRelayOnly` is `false`, peers exchange host/STUN IP candidates directly. When `TurnRelayOnly` is `true`, peer IPs stay hidden from each other (and fail closed if TURN is misconfigured), though the TURN server still observes both peer IPs, ports, timestamps, and byte volumes. |
| **Memory-only signaling** | Call invites, SDP offers/answers, and ICE candidates stay in Jellyfin server memory only and are pruned on hangup, expiry, or server restart. |
| **Platform differences** | **Linux:** simplest UDP port range performance on native sockets. **Docker Compose:** publishing wide UDP port ranges (`ports:`) creates heavy NAT/proxy overhead; prefer a bounded `min-port`/`max-port` range or `network_mode: host` on Linux with host firewalling. **Kubernetes:** CNI `NetworkPolicy` enforcement, `LoadBalancer`/`NodePort` source-IP preservation vs. SNAT, and UDP idle timeouts vary by platform. **WebKit/iOS:** volume sliders may be read-only and native video fullscreen hides HTML call overlays. |

See [examples/coturn/README.md](../examples/coturn/README.md) for reference templates (not integration-tested against live hosts or clusters).
