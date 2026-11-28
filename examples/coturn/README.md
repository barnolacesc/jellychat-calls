# Generic Coturn Reference Examples

These files are **unverified reference templates** for pairing [JellyChat Calls](../../docs/calls.md) with an optional external Coturn TURN server on:

- [Linux (`systemd` + `nftables`)](linux/)
- [Docker Compose](compose/)
- [Kubernetes (generic manifests)](kubernetes/coturn-manifests.yaml)

> [!WARNING]
> **Dev tooling / optional external relay only — not live-deployment-tested:**
> - **Not required:** JellyChat Calls requires **no** TURN server, reverse proxy, or Kubernetes cluster for chat, signaling, or direct LAN/permissive-NAT calls. In local development, disposable Caddy and optional Coturn containers are dev tooling only, not personal or production infrastructure.
> - **Reference only:** None of these deployment templates have been tested against live hosts or a cluster. Validate image digests, TLS certificates, NAT mappings, firewall rules, and CNI `NetworkPolicy` enforcement in your own environment before exposing anything to the internet.

## 1. Generate a shared secret file

Jellyfin's `TurnSecretFile` (or `JELLYCHAT_TURN_SECRET_FILE`) requires a file of at least 32 characters containing the same static-auth-secret used by Coturn (`use-auth-secret` + `static-auth-secret`).

Generate a 64-character hex secret locally (never commit this file):

```bash
umask 077
openssl rand -hex 32 > turn-secret.txt
```

Mount or copy `turn-secret.txt` with `0400` / `0600` permissions (owned by the service user) to:

- The Coturn runtime (via file-based config assembly in these examples), and
- The Jellyfin server (configured via **Dashboard -> Plugins -> JellyChat -> Calls -> Secret file path** or `JELLYCHAT_TURN_SECRET_FILE`).

## 2. Pin an immutable Coturn image digest

For container deployments (Docker Compose and Kubernetes), replace `<pin-version>` and `<replace-with-verified-digest>` in:

```text
coturn/coturn:<pin-version>@sha256:<replace-with-verified-digest>
```

Always verify and pin the immutable `sha256` digest from an upstream registry you trust rather than using a floating tag.

## 3. Configure JellyChat Calls

In **Dashboard -> Plugins -> JellyChat -> Calls** (or via environment variables):

- **Enable two-person video calls (`CallsEnabled` / `JELLYCHAT_CALLS_ENABLED`):** `On` (`true`)
- **STUN URLs (`StunUrls` / `JELLYCHAT_STUN_URLS`):** Optional (leave blank when using `TurnRelayOnly`, as relay-only mode does not use STUN/direct candidates)
- **Relay-only mode (`TurnRelayOnly` / `JELLYCHAT_TURN_RELAY_ONLY`):** `On` (`true`) to force `iceTransportPolicy: "relay"` (fails closed if `TurnUrls` or `TurnSecretFile` is missing/unreadable/invalid), or `Off` (`false`) to allow direct/STUN fallback
- **Relay URLs (`TurnUrls` / `JELLYCHAT_TURN_URLS`):**

```text
turn:turn.example.com:3478?transport=udp
turns:turn.example.com:5349?transport=tcp
```

  (Omit `turns:` if you have not configured a CA-signed TLS certificate for `turn.example.com`.)
- **Secret file path (`TurnSecretFile` / `JELLYCHAT_TURN_SECRET_FILE`):** `/path/to/turn-secret.txt` on the Jellyfin host/container.

## 4. Network, NAT, TLS, quota, and egress topology

- **Ports:**
  - `3478/udp` and `3478/tcp`: STUN/TURN control and UDP/TCP relay (`turn:`).
  - `5349/tcp`: TURN over TLS (`turns:`). Requires a trusted CA-signed certificate matching `turn.example.com`.
  - `49152-50151/udp`: Bounded ephemeral relay range matching `min-port` / `max-port` (expand if needed for high concurrency).
- **NATed Coturn host:** Set `external-ip=<PUBLIC_IPV4>/<LOCAL_IPV4>` in `turnserver.conf.template` and forward `3478/udp`, `3478/tcp`, `5349/tcp`, and `49152-50151/udp`.
- **Independent egress restriction with true topology:**
  - `denied-peer-ip` inside Coturn is defense-in-depth only.
  - Also enforce independent host (`nftables`), container-host, or Kubernetes (`NetworkPolicy`) egress blocks matching your **actual routed interfaces and CIDRs** so Coturn cannot relay packets into loopback, RFC1918 LANs, link-local metadata (`169.254.0.0/16`), CGNAT (`100.64.0.0/10`), ULA (`fc00::/7`), or internal Jellyfin/cluster subnets.
- **Platform differences:**
  - **Linux:** Native sockets avoid Docker userland/iptables port-range overhead.
  - **Docker Compose:** Publishing large UDP port ranges in bridge mode creates heavy NAT rules; these examples bound `min-port`/`max-port` to `49152-50151` and note `network_mode: host` on Linux as an alternative when paired with host firewalling.
  - **Kubernetes:** Enforcement depends on CNI `NetworkPolicy` support, service/load-balancer SNAT vs. client source-IP preservation, and cloud/LB UDP idle timeouts.
