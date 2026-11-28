# Architecture

**JellyChat Calls** is a self-contained Jellyfin 12 plugin (plugin GUID `8cad27a9-36a6-4fa4-82a9-95a77ecf9ee8`, assembly `Jellyfin.Plugin.JellyChatCalls`) that embeds SyncPlay room chat and opt-in two-person WebRTC video calls directly into Jellyfin Web.

No extra signaling server, database, reverse proxy, or Kubernetes cluster is required.

## System Topology

```mermaid
flowchart LR
  subgraph Clients["Jellyfin Web Browsers (HTTPS / localhost)"]
    A["Peer A (Injected React UI)"]
    B["Peer B (Injected React UI)"]
  end

  subgraph Jellyfin["Jellyfin Server (.NET 10 / 12.0.0.0 ABI)"]
    Auth["Token + Device + Session Resolver"]
    SyncPlay["ISyncPlayManager Membership Check"]
    Mem["In-Memory Room & Call Store"]
    Ice["JellyChatCallOptions (STUN / TURN HMAC)"]
  end

  subgraph External["Optional External ICE Infrastructure"]
    STUN["STUN Server (StunUrls)"]
    TURN["Coturn TURN Relay (TurnUrls + Host Firewall Egress Filter)"]
  end

  A <-->|"HTTPS: /JellyChat/Sync, /Events, /Room, /Calls"| Auth
  B <-->|"HTTPS: /JellyChat/Sync, /Events, /Room, /Calls"| Auth
  Auth --> SyncPlay
  SyncPlay --> Mem
  Mem --> Ice
  A -.->|"ICE / STUN (only when TurnRelayOnly=false)"| STUN
  B -.->|"ICE / STUN (only when TurnRelayOnly=false)"| STUN
  A <-->|"Direct UDP Media (DTLS-SRTP, when TurnRelayOnly=false)"| B
  A <-->|"Relayed Media (DTLS-SRTP via 3478/5349 + UDP relay)"| TURN
  B <-->|"Relayed Media (DTLS-SRTP via 3478/5349 + UDP relay)"| TURN
```

## Authentication & Authorization

- **Jellyfin user token required:** All `/JellyChat/*` API endpoints (except embedded static assets under `/JellyChat/Assets/*`) require an authenticated Jellyfin user token (`[Authorize]`). API keys (`Jellyfin-IsApiKey`) are rejected.
- **Canonical device & session binding:** `JellyChatCallerResolver` checks the token against Jellyfin's `IDeviceManager` and resolves the single active `SessionInfo` from `ISessionManager`, rejecting mismatched client/device claims.
- **Optional room password:** SyncPlay room owners can set an optional in-memory room password (PBKDF2-SHA256 hashed with per-room salt) that gates both room chat events and call controls per session.

## SyncPlay-Only Scoping & Signaling

- **Authoritative room source:** JellyChat Calls never trusts client-supplied room membership. Every sync, event, room, and call request resolves the caller's active SyncPlay group directly from Jellyfin's `ISyncPlayManager`.
- **Two-person call state machine:** `/JellyChat/Calls` manages 1-to-1 invitations between active members of the same SyncPlay group. Call invites, accept/reject transitions, generation counters, and SDP/ICE signaling live strictly in `JellyChatCallStore` in server memory.
- **Scoped signaling inbox:** Offers, answers, and ICE candidates are bounded in size/count and delivered only to the verified peer session after the callee accepts.

## STUN, TURN, and Independent Media Plane

- **Independent media plane:** Audio and video frames do not flow through Jellyfin. Browsers negotiate an independent WebRTC `RTCPeerConnection` encrypted end-to-end with DTLS-SRTP.
- **Opt-in default off:** `CallsEnabled` defaults to `false`. When disabled, `/JellyChat/Calls*` returns `404` and SyncPlay chat-only behavior is unchanged.
- **STUN (`StunUrls`):** Optional STUN servers assist direct NAT traversal when `TurnRelayOnly` is `false`.
- **Server secret-file TURN (`TurnUrls` + `TurnSecretFile`):** When configured, Jellyfin reads the >= 32-character Coturn `static-auth-secret` from disk on the server and issues short-lived (10-minute) HMAC-SHA1 credentials via `GET /JellyChat/Calls/{callId}/Ice` only after the call is accepted. Previously issued TURN REST leases remain usable at Coturn until their expiry timestamp; however, app-side revocation (call end, SyncPlay departure, session change, or disabling calls) immediately stops new credential issuance and signaling once processed by Jellyfin.
- **Fail-closed relay-only (`TurnRelayOnly`):** When enabled, clients are constrained to `iceTransportPolicy: "relay"` and STUN/direct fallback is suppressed. If valid `TurnUrls` or a readable `TurnSecretFile` are unavailable, ICE issuance **fails closed** rather than leaking peer IPs via direct candidates.

## Privacy & Trust Boundaries

| Boundary | Protection & Behavior |
| --- | --- |
| **Server & signaling trust** | Jellyfin acts as the trusted signaling and authentication broker; the party administering the Jellyfin server controls injected web assets, user/session resolution, and SDP/DTLS fingerprint exchange. There is **no independent, provider-proof end-to-end encryption** against a compromised or malicious Jellyfin administrator. |
| **Server persistence** | Chat history (last 200 events/room), room passwords, and call state/signaling stay in Jellyfin memory only and are purged when rooms empty or the server restarts. |
| **TURN shared secret & leases** | `TurnSecretFile` is read only on the Jellyfin server and never returned to browsers. Short-lived TURN REST credentials issued prior to hangup/revocation stay valid at Coturn until their expiry timestamp, while Jellyfin immediately halts further signaling and new ICE issuance once revocation is processed. |
| **Peer IP exposure** | Direct/STUN ICE exchanges host and reflexive IP candidates between participants. `TurnRelayOnly = true` hides peer IPs from each other (and fails closed if TURN is unavailable). |
| **TURN relay visibility** | An external TURN server cannot decrypt DTLS-SRTP media, but observes both peers' IPs, ports, timing, and byte counts. |
| **TURN egress boundary** | Coturn `denied-peer-ip` rules are defense-in-depth only; operators must enforce independent host/network/cluster egress rules matching their true topology so TURN cannot relay into private LAN, loopback, link-local, or Jellyfin subnets. |
| **Browser media capture** | Camera and microphone capture (`getUserMedia`) requires explicit user action after call acceptance and a browser secure context (`https://` or `localhost`/`127.0.0.1`). |

## Architectural Assumptions & Limits

- **Single-instance Jellyfin:** In-memory chat and call state assume one Jellyfin server process (not clustered multi-replica Jellyfin instances).
- **Web client target:** Designed for Jellyfin Web (and webview-hosted wrappers); native Jellyfin apps that do not render Jellyfin Web are not targets.
- **Route/asset exclusivity:** Keeps `/JellyChat/*` routes and `/JellyChat/Assets/*` names. Runtime middleware can suppress duplicate injection, but coexistence with original `itsmeares/jellychat` is unsupported; uninstall the original beforehand.
- **Current validation boundary:**
  - **Jellyfin 12.0:** Plugin injection, auth, SyncPlay, chat, and the security suite passed (the WebRTC media matrix did not run on 12.0).
  - **Jellyfin 12.4 (synthetic media matrix):** Chromium and Firefox decoded bidirectional audio and video over direct, TURN UDP, and TURN TLS; Linux WebKit decoded direct and TURN UDP, while the Linux WebKit ICE stack rejected the lab certificate authority for TURN TLS. Chromium accepted the same chain. [Compatibility investigation](webkit-turn-tls.md).
  - **Pending:** Physical macOS/iOS Safari and a real two-home (cross-NAT WAN) pilot remain open.
