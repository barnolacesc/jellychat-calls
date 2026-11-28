#!/usr/bin/env bash
# Trivy filesystem scan and pinned example container image scan (vulnerabilities, misconfig, licenses).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/ci/common.sh
source "$SCRIPT_DIR/common.sh"

REPO_ROOT="$(ci_repo_root)"
cd "$REPO_ROOT"

TRIVY_BIN="${TRIVY_BIN:-trivy}"
TRIVY_SEVERITY="${TRIVY_SEVERITY:-HIGH,CRITICAL}"
TRIVY_SKIP_DIRS="${TRIVY_SKIP_DIRS:-web-src/node_modules,artifacts,out}"

run_trivy() {
  if command -v "$TRIVY_BIN" >/dev/null 2>&1; then
    "$TRIVY_BIN" "$@"
  elif [[ -n "${TRIVY_IMAGE:-}" ]]; then
    ci_require_cmd docker "Install trivy locally or provide Docker."
    ci_verify_pinned_image_ref "$TRIVY_IMAGE"
    docker run --rm -v "$REPO_ROOT:/src" -w /src "$TRIVY_IMAGE" "$@"
  else
    ci_die "trivy not found on PATH and TRIVY_IMAGE not set. Install trivy or set TRIVY_IMAGE=<image>@sha256:<digest>."
  fi
}

ci_log "Running Trivy filesystem vulnerability, misconfiguration, and license scan..."
run_trivy fs \
  --scanners vuln,misconfig,license \
  --severity "$TRIVY_SEVERITY" \
  --skip-dirs "$TRIVY_SKIP_DIRS" \
  --exit-code 1 \
  "$REPO_ROOT"

# Pinned example images (such as Jellyfin 12.4 and .NET 10 SDK) supplied via whitespace-separated
# TRIVY_EXAMPLE_IMAGES env var. Strict pinning requires @sha256: digests.
if [[ -n "${TRIVY_EXAMPLE_IMAGES:-}" ]]; then
  for img in $TRIVY_EXAMPLE_IMAGES; do
    ci_verify_pinned_image_ref "$img"
    ci_log "Scanning pinned example image: $img"
    run_trivy image \
      --scanners vuln,license \
      --severity "$TRIVY_SEVERITY" \
      --ignore-unfixed \
      --exit-code 1 \
      "$img"
  done
else
  ci_warn "TRIVY_EXAMPLE_IMAGES not set; skipping pinned example container image scan. Set TRIVY_EXAMPLE_IMAGES='<image>@sha256:<digest> ...' to enable."
fi

ci_log "Trivy checks passed."
