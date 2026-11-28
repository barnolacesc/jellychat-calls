# JellyChat Calls & TURN Guide

JellyChat Calls adds opt-in two-person WebRTC video calling to SyncPlay rooms. It requires **no extra signaling server, no database, no reverse proxy, and no Kubernetes cluster** for chat or call signaling.

## Current status vs. planned options

- **Implemented now:**
  - Admin opt-in (`CallsEnabled`, **off by default**).
  - Direct ICE (`iceServers: []`) when no TURN URLs/secret are configured.
  - Optional server-side Coturn TURN relay (`TurnUrls` + `TurnSecretFile`, or `JELLYCHAT_CALLS_ENABLED`, `JELLYCHAT_TURN_URLS`, `JELLYCHAT_TURN_SECRET_FILE`).
  - Lab-tested on Jellyfin `12.0` and `12.4` with Chromium, Firefox, and Linux WebKit.
- **Planned in parallel:**
  - Optional STUN server configuration.
  - User/admin relay-only ICE selection (`iceTransportPolicy: "relay"`) alongside server secret-file TURN.
- **Not yet tested:**
  - Actual macOS/iOS Safari hardware/OS builds and physical two-home (cross-NAT WAN) sessions.

## Admin configuration

Open **Dashboard -> Plugins -> JellyChat -> Calls**:

| Setting | Env override | Default | Notes |
| --- | --- | --- | --- |
| Enable two-person video calls (`CallsEnabled`) | `JELLYCHAT_CALLS_ENABLED` | `false` | Controls whether `/JellyChat/Calls` endpoints and UI call triggers are active. |
| Relay URLs (`TurnUrls`) | `JELLYCHAT_TURN_URLS` | empty | Up to 4 comma- or newline-separated `turn:` or `turns:` endpoints (for example `turn:turn.example.com:3478?transport=udp`). Leave blank for direct ICE only. |
| Secret file path (`TurnSecretFile`) | `JELLYCHAT_TURN_SECRET_FILE` | empty | Path on the Jellyfin server to a file containing the Coturn static-auth-secret (at least 32 characters). Never sent to browsers. |

Environment variables take precedence over saved plugin settings when set.

### How TURN credentials are issued

1. A caller invites a SyncPlay peer via `POST /JellyChat/Calls` (`kind: "invite"`).
2. Only after the callee accepts (`kind: "accept"`) can either endpoint fetch `GET /JellyChat/Calls/{callId}/Ice`.
3. Jellyfin reads the secret file on the server, generates a 10-minute Coturn REST HMAC-SHA1 credential scoped to `<expiry>:<callId>:<role>`, and returns it to the authenticated participant.
4. Active calls renew credentials automatically before expiry.

## Packet, port, and NAT behavior

- **Signaling path:** Uses the same-origin Jellyfin HTTPS connection (`/JellyChat/Calls`, `/JellyChat/Calls/{callId}/Ice`). No extra signaling port is opened on Jellyfin.
- **Direct ICE path:** When both peers can reach each other directly (same LAN or permissive NAT), media flows peer-to-peer over UDP using DTLS-SRTP.
- **TURN relay path:** When either peer is behind symmetric NAT, carrier-grade NAT (CGNAT), or a strict firewall, ICE falls back to Coturn:
  - `3478/udp` and `3478/tcp`: STUN/TURN control and UDP/TCP relay signaling (`turn:`).
  - `5349/tcp` (and `5349/udp` if DTLS is enabled): TURN over TLS (`turns:`).
  - Ephemeral UDP relay range (for example `49152-50151/udp` or `49152-65535/udp` matching `min-port`/`max-port` in `turnserver.conf`): allocated per peer session for relayed media.
- **NAT & hairpinning:** If Coturn itself runs behind NAT, configure `external-ip=<PUBLIC_IPV4>/<LOCAL_IPV4>` in `turnserver.conf` and forward `3478/udp`, `3478/tcp`, `5349/tcp`, and the configured `min-port`-`max-port` UDP range.

## Independent egress restriction with true topology

A TURN server is an arbitrary UDP/TCP relay unless constrained. **Do not rely on Coturn's `denied-peer-ip` rules alone.** Enforce independent firewall or `NetworkPolicy` egress restrictions that match your **true network topology**:

1. **Block private, loopback, link-local, CGNAT, and internal service ranges** as relay targets (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `100.64.0.0/10`, `::1/128`, `fc00::/7`, `fe80::/10`) plus any Jellyfin host, database, or cluster pod/service CIDRs.
2. **Enforce outside Coturn as well:**
   - **Linux host:** `nftables` / `ufw` egress rules on the host interface.
   - **Docker Compose:** Host firewall rules (and avoid placing Coturn on an internal Docker network shared with Jellyfin or private backends).
   - **Kubernetes:** A `NetworkPolicy` blocking RFC1918/cluster/metadata egress while permitting public WAN relay ports and DNS, verified against your CNI plugin.
3. **Verify topology assumptions:** If you want two peers on the same LAN to talk directly, direct ICE handles LAN traffic without going through TURN—do not punch LAN holes into Coturn's egress policy.

## TLS, quota, privacy, and security differences

| Area | Details & trade-offs |
| --- | --- |
| **Browser secure context** | `getUserMedia` (camera/mic) requires `https://` or `http://localhost` / `127.0.0.1`. Plain HTTP over a LAN IP blocks camera and microphone access. |
| **`turn:` vs `turns:`** | WebRTC always encrypts media end-to-end with DTLS-SRTP. `turn:` uses UDP (lowest latency, no head-of-line blocking). `turns:` wraps TURN in TLS over TCP (`5349/tcp`), requires a valid CA-signed certificate matching the `turns:` hostname (self-signed certs fail in browsers), and can penetrate restrictive TCP-only firewalls at the cost of TCP head-of-line delay. |
| **Quotas & abuse limits** | Jellyfin bounds call polling and event rates (`JellyChatRequestBudget`, max 48 concurrent calls in memory). On Coturn, set `user-quota`, `total-quota`, `max-bps`, and `stale-nonce=600` to cap bandwidth and allocation exhaustion. |
| **IP & metadata privacy** | In direct/auto ICE mode, peers exchange host/reflexive IP candidates directly. Relay-only mode (planned) hides peer IPs from each other, though the TURN server still observes both peer IPs, ports, timestamps, and byte volumes. |
| **Memory-only signaling** | Call invites, SDP offers/answers, and ICE candidates stay in Jellyfin server memory only and are pruned on hangup, expiry, or server restart. |
| **Platform differences** | **Linux:** simplest UDP port range performance on native sockets. **Docker Compose:** publishing wide UDP port ranges (`ports:`) creates heavy NAT/proxy overhead; prefer a bounded `min-port`/`max-port` range or `network_mode: host` on Linux with host firewalling. **Kubernetes:** CNI `NetworkPolicy` enforcement, `LoadBalancer`/`NodePort` source-IP preservation vs. SNAT, and UDP idle timeouts vary by platform. **WebKit/iOS:** volume sliders may be read-only and native video fullscreen hides HTML call overlays. |

See [examples/coturn/README.md](../examples/coturn/README.md) for reference templates (not integration-tested against live hosts or clusters).
