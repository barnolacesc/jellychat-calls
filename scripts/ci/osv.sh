#!/usr/bin/env bash
# OSV-Scanner vulnerability scan for npm lockfiles and generated CycloneDX/SPDX SBOMs.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/ci/common.sh
source "$SCRIPT_DIR/common.sh"

REPO_ROOT="$(ci_repo_root)"
cd "$REPO_ROOT"

OSV_BIN="${OSV_BIN:-osv-scanner}"
SBOM_DIR="${SBOM_DIR:-$REPO_ROOT/artifacts/sbom}"

run_osv() {
  if command -v "$OSV_BIN" >/dev/null 2>&1; then
    "$OSV_BIN" "$@"
  elif [[ -n "${OSV_IMAGE:-}" ]]; then
    ci_require_cmd docker "Install osv-scanner locally or provide Docker."
    ci_verify_pinned_image_ref "$OSV_IMAGE"
    docker run --rm -v "$REPO_ROOT:/src" -w /src "$OSV_IMAGE" "$@"
  else
    ci_die "osv-scanner not found on PATH and OSV_IMAGE not set. Install osv-scanner or set OSV_IMAGE=<image>@sha256:<digest>."
  fi
}

SCAN_ARGS=(scan --lockfile=web-src/package-lock.json)

# Scan generated SBOMs for NuGet/transitive coverage without mutating .csproj for packages.lock.json.
if [[ -d "$SBOM_DIR" ]]; then
  while IFS= read -r sbom_file; do
    SCAN_ARGS+=("--sbom=${sbom_file}")
  done < <(find "$SBOM_DIR" -type f \( -name '*.cdx.json' -o -name '*.spdx.json' \) | sort)
else
  ci_warn "No SBOM directory at $SBOM_DIR. Run scripts/ci/sbom-license.sh first to include NuGet transitive coverage in OSV-Scanner."
fi

ci_log "Running OSV-Scanner: ${SCAN_ARGS[*]}"
run_osv "${SCAN_ARGS[@]}"

ci_log "OSV-Scanner check passed."
