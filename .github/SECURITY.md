# Security Policy

## Supported versions

Only the latest release of **JellyChat Calls** receives security fixes. JellyChat Calls targets Jellyfin `12.x` (`12.0.0.0` plugin ABI).

## Reporting a vulnerability

If you find a security problem, **do not open a public GitHub issue** or share exploit details publicly.

> [!NOTE]
> **GitHub Private Vulnerability Reporting is pending manual repository setup.**
> Once Private Vulnerability Reporting (GitHub Security Advisories) is manually enabled on the repository, submit reports privately at `<PLACEHOLDER_SECURITY_ADVISORY_URL>` (for example `https://example.invalid/<owner>/<repo>/security/advisories/new` after replacing with the published repository URL). Until that setup is complete, do not post sensitive findings in public issues or discussions.

When reporting privately, include:

- the affected route, setting, or component (for example `/JellyChat/Calls`, `/JellyChat/Room`, `/JellyChat/Events`, or TURN credential issuance)
- minimal reproduction steps using test accounts and non-production data
- expected impact (for example cross-room signaling/message exposure, session impersonation, or TURN secret/relay abuse)
- any suggested mitigation

Do not include real server domains, personal emails, tokens, passwords, cookies, or TURN static secrets in reports.

## Response goals

- acknowledge receipt promptly
- validate the report
- prepare a fix and release plan
- disclose publicly after a fix is available when appropriate
