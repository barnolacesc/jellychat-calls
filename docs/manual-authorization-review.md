# Manual Authorization and Security Review Guide

Automated tools (CodeRabbit, Roslyn/StyleCop analyzers, TypeScript AST checks, Gitleaks, Trivy) flag common patterns, but human reviewers are required to approve every pull request touching authentication, authorization, signaling, TURN leases, or CI permissions.

Use this checklist before approving any PR affecting those areas.

## 1. Authentication and SyncPlay Authority (`Api/`, `Infrastructure/`)

- [ ] **Jellyfin authentication enforced:** Every `/JellyChat/*` endpoint requires an authenticated Jellyfin user/session (`[Authorize]` or equivalent Jellyfin policy) unless explicitly public (only static client assets under `/JellyChat/Assets/*` if intended).
- [ ] **Server-derived identity:** User IDs, usernames, peer IDs, and device/session identifiers are extracted from the authenticated Jellyfin session/claims on the server—never trusted from request bodies, query strings, or headers.
- [ ] **Authoritative SyncPlay membership:** `/JellyChat/Sync`, `/JellyChat/Events`, `/JellyChat/Room*`, and any signaling endpoints resolve the caller's active SyncPlay group directly from Jellyfin's authoritative SyncPlay state on every call. Leaving SyncPlay immediately ends room access.

## 2. Signaling Scope, Immediate Revocation, and TURN Brief Leases

- [ ] **Room-scoped signaling:** Offers, answers, ICE candidates, and call state transitions are accepted and delivered **only** between participants currently in the same SyncPlay group whose JellyChat sessions are unlocked (when room password protection is enabled).
- [ ] **Immediate revocation:** Leaving the SyncPlay group, switching groups, session logout/expiry, room password change/lock, or kick/removal immediately invalidates active signaling subscriptions, cancels pending long-poll/signaling waiters, and revokes any active TURN/call lease for that session.
- [ ] **Brief TURN leases:**
  - TURN credentials are minted with a short, bounded TTL (brief lease, not long-lived credentials).
  - Long-lived TURN shared secrets (`static-auth-secret`) stay server-side only (never returned in API responses, `JellyChat.debug()`, or logs).
  - Lease state and credentials are held in memory only—never written to disk.

## 3. Room Ownership and Password Protection

- [ ] **Owner-only mutations:** `PUT /JellyChat/Room/Password` and `DELETE /JellyChat/Room/Password` verify that the caller is the current authoritative room owner.
- [ ] **Atomic ownership handoff:** When the owner leaves SyncPlay, ownership transfers atomically to the earliest remaining participant without TOCTOU races or orphaned ownership.
- [ ] **Per-session unlock isolation:** Unlocking a password-protected room grants access only to the specific Jellyfin session/device, not across all sessions of the same user account.
- [ ] **Constant-time verification & zero secret leakage:** Password checks use constant-time comparison; APIs, `JellyChat.debug()`, and logs never expose the plaintext password, hash, or salt.

## 4. Explicit Retry Bounds, Media Cleanup, and Concurrency

- [ ] **Bounded retries:** Frontend and backend retry loops (long-poll, signaling, ICE restart) use bounded retry counts, exponential backoff with jitter, and explicit cancellation (`AbortController` / `CancellationToken`). Terminal auth errors (`401`/`403`), room leave, or revocation stop retries immediately.
- [ ] **Explicit media & DOM cleanup:** On call hangup, peer departure, room leave, route navigation, or component unmount:
  - All `MediaStreamTrack` instances are stopped (`track.stop()`).
  - `RTCPeerConnection` and `RTCDataChannel` instances are closed and dereferenced.
  - Media element `srcObject` references are cleared (`null`).
  - `MutationObserver`s, `setInterval`/`setTimeout` timers, and event listeners are disconnected/removed.
- [ ] **Concurrency & memory caps:** Lock ordering, `ConcurrentDictionary`, `SemaphoreSlim`, and async wait/wakeup paths have no deadlocks, lost wakeups, or unbounded growth. Rooms remain capped at 200 events in memory and are completely destroyed when the last participant leaves.

## 5. Admin Configuration and Custom CSS (`Configuration/`, `web-src/`)

- [ ] **Admin-only settings:** Server-wide theme, Custom CSS, and any TURN/signaling server settings are editable only by Jellyfin administrators and never expose write-only secrets back to regular users.
- [ ] **XSS & player isolation:** Chat messages and Custom CSS cannot inject executable `<script>` or unsafe HTML; `wheel` and keyboard events inside JellyChat remain isolated from Jellyfin's video player shortcuts.

## 6. CI/Automation and Release Separation (`.github/`, `scripts/`)

- [ ] **Least-privilege workflows:** PR workflows stay read-only (`permissions: {}` at root, `contents: read` per job), set `persist-credentials: false`, pass zero secrets to untrusted PRs, and never use `pull_request_target` or privileged `workflow_run`.
- [ ] **Immutable pins:** Third-party GitHub Actions use verified 40-character commit SHAs; container references use `@sha256:` digests.
- [ ] **No production/release bleed:** CI scripts never touch production servers or `k3s`, and never overlap `.github/workflows/release.yaml` or edit `manifest.json` / `build.yaml` versions.
