#!/usr/bin/env bash
# Package vulnerability and deprecation audits for npm and NuGet.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/ci/common.sh
source "$SCRIPT_DIR/common.sh"

REPO_ROOT="$(ci_repo_root)"
cd "$REPO_ROOT"

NPM_AUDIT_LEVEL="${NPM_AUDIT_LEVEL:-high}"
SLN="Jellyfin.Plugin.JellyChat.sln"

ci_require_cmd npm "Install npm."
ci_require_cmd dotnet "Install .NET 10 SDK."

ci_log "Running npm audit (audit-level=${NPM_AUDIT_LEVEL})..."
npm --prefix web-src audit "--audit-level=${NPM_AUDIT_LEVEL}"

ci_log "Restoring NuGet packages for vulnerability audit..."
dotnet restore "$SLN"

ci_log "Checking NuGet transitive packages for known vulnerabilities..."
vuln_output="$(dotnet list "$SLN" package --vulnerable --include-transitive 2>&1)" || {
  printf '%s\n' "$vuln_output" >&2
  ci_die "dotnet list package --vulnerable failed."
}
printf '%s\n' "$vuln_output"

# dotnet list --vulnerable exits 0 even when vulnerabilities are listed; fail explicitly on findings.
if printf '%s\n' "$vuln_output" | grep -qiE 'has the following vulnerable packages|\b(Critical|High|Moderate|Low)\b[[:space:]]+https?://'; then
  ci_die "Vulnerable NuGet packages detected. Review output above."
fi

ci_log "Checking NuGet packages for deprecation advisories (informational)..."
dotnet list "$SLN" package --deprecated --include-transitive || ci_warn "Deprecated package check returned non-zero."

ci_log "Package vulnerability audits passed."
